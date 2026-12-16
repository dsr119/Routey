import Link from "next/link";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { businesses, crews, timeEntries, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { addDays, dayLabel, hhmmIn, hoursLabel, isDay, minutesBetween, todayIn, weekStart } from "@/lib/dates";
import { addTime, deleteTime, updateTime } from "@/app/actions/field";
import ActionForm from "@/components/ActionForm";

export default async function Timesheets({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const today = todayIn(tz);
  const asked = (await searchParams).week;
  const monday = weekStart(isDay(asked) ? asked : today);
  const sunday = addDays(monday, 6);
  // A day starts at midnight where the business is; pad by a day each side and
  // filter on the local date below.
  const from = new Date(`${addDays(monday, -1)}T00:00:00Z`);
  const to = new Date(`${addDays(sunday, 2)}T00:00:00Z`);
  const now = new Date();

  const rows = (
    await db
      .select({
        id: timeEntries.id,
        clockIn: timeEntries.clockIn,
        clockOut: timeEntries.clockOut,
        editedBy: timeEntries.editedBy,
        note: timeEntries.note,
        userId: users.id,
        name: users.name,
      })
      .from(timeEntries)
      .innerJoin(users, eq(timeEntries.userId, users.id))
      .where(
        and(eq(timeEntries.businessId, owner.businessId), gte(timeEntries.clockIn, from), lt(timeEntries.clockIn, to)),
      )
      .orderBy(asc(users.name), asc(timeEntries.clockIn))
  )
    .map((r) => ({ ...r, day: todayIn(tz, r.clockIn) }))
    .filter((r) => r.day >= monday && r.day <= sunday);

  const people = [...new Map(rows.map((r) => [r.userId, r.name])).entries()];
  const minutes = (r: (typeof rows)[number]) => minutesBetween(r.clockIn, r.clockOut ?? now);
  const employees = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.businessId, owner.businessId), eq(users.role, "employee"), eq(users.active, true)))
    .orderBy(asc(users.name));
  const crewList = await db
    .select({ id: crews.id, name: crews.name })
    .from(crews)
    .where(and(eq(crews.businessId, owner.businessId), eq(crews.active, true)))
    .orderBy(asc(crews.name));
  const short = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Week of {short(monday)}</h1>
        </div>
        <nav className="dayswitch" aria-label="Pick a week">
          <Link
            className="button secondary"
            href={`/owner/team/time?week=${addDays(monday, -7)}`}
            aria-label="Week before"
          >
            ←
          </Link>
          {monday !== weekStart(today) && (
            <Link className="button secondary" href="/owner/team/time">
              This week
            </Link>
          )}
          <Link
            className="button secondary"
            href={`/owner/team/time?week=${addDays(monday, 7)}`}
            aria-label="Next week"
          >
            →
          </Link>
          <a className="button secondary" href={`/owner/export/time.csv?from=${monday}&to=${sunday}`}>
            Download CSV
          </a>
        </nav>
      </div>

      <div className="split">
        <section>
          {people.length === 0 && <p className="ruled muted">No time this week.</p>}
          {people.map(([userId, name]) => {
            const mine = rows.filter((r) => r.userId === userId);
            const total = mine.reduce((t, r) => t + minutes(r), 0);
            return (
              <section key={userId} className="ruled">
                <div className="row between">
                  <h2 style={{ margin: 0 }}>{name}</h2>
                  <b className="num display" style={{ fontSize: "var(--fs-2)" }}>
                    {hoursLabel(total)}
                  </b>
                </div>
                <table className="fixed-cols" style={{ marginTop: 8 }}>
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>In</th>
                      <th>Out</th>
                      <th className="num">Hours</th>
                      <th>
                        <span className="sr-only">Edit</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {mine.map((r) => (
                      <tr key={r.id}>
                        <td className="nowrap">
                          {short(r.day)}
                          {r.editedBy && <div className="hint">Added or changed by hand</div>}
                          {r.note && <div className="hint">{r.note}</div>}
                        </td>
                        <td className="num">{hhmmIn(tz, r.clockIn)}</td>
                        <td className="num">
                          {r.clockOut ? hhmmIn(tz, r.clockOut) : <span className="state on_site">Still in</span>}
                        </td>
                        <td className="num">{hoursLabel(minutes(r))}</td>
                        <td className="right" style={{ width: 1 }}>
                          <details className="pop">
                            <summary aria-label={`Edit ${name}, ${short(r.day)}`}>Edit</summary>
                            <div className="pop-panel">
                              <ActionForm action={updateTime} submit="Save" keep>
                                <input type="hidden" name="entryId" value={r.id} />
                                <input type="hidden" name="day" value={r.day} />
                                <div className="fields">
                                  <label className="short">
                                    In
                                    <input type="time" name="start" defaultValue={hhmmIn(tz, r.clockIn)} required />
                                  </label>
                                  <label className="short">
                                    Out
                                    <input
                                      type="time"
                                      name="end"
                                      defaultValue={r.clockOut ? hhmmIn(tz, r.clockOut) : ""}
                                    />
                                  </label>
                                </div>
                              </ActionForm>
                              <form action={deleteTime} style={{ marginTop: 8 }}>
                                <input type="hidden" name="entryId" value={r.id} />
                                <button className="link danger">Delete entry</button>
                              </form>
                            </div>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            );
          })}
        </section>

        <aside className="rail">
          <section className="ruled">
            <h2>Add time</h2>
            <p className="hint">Pick a crew to add the same hours for everyone on it.</p>
            <ActionForm action={addTime} submit="Add time" keep>
              <label>
                Who
                <select name="who">
                  <optgroup label="Crews">
                    {crewList.map((c) => (
                      <option key={c.id} value={`crew:${c.id}`}>
                        Everyone on {c.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Employees">
                    {employees.map((e) => (
                      <option key={e.id} value={`user:${e.id}`}>
                        {e.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
              <label>
                Day
                <input type="date" name="day" defaultValue={today} required />
              </label>
              <div className="fields">
                <label className="short">
                  In
                  <input type="time" name="start" required />
                </label>
                <label className="short">
                  Out
                  <input type="time" name="end" />
                </label>
              </div>
              <label>
                Note <span className="hint">Optional</span>
                <input name="note" placeholder="Forgot to clock in" />
              </label>
            </ActionForm>
          </section>
          <p className="hint" style={{ marginTop: 16 }}>
            {dayLabel(monday)} to {dayLabel(sunday)}.
          </p>
        </aside>
      </div>
    </>
  );
}
