import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { businesses, crewMembers, crews, timeEntries, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { addDays, atLocal, hoursLabel, isDay, minutesBetween, todayIn, weekStart } from "@/lib/dates";

export default async function TimeReport({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const today = todayIn(tz);
  const p = await searchParams;
  const fromDay = isDay(p.from) ? p.from : weekStart(today);
  const toDay = isDay(p.to) && p.to >= fromDay ? p.to : today;
  const from = atLocal(fromDay, "00:00", tz)!;
  const to = atLocal(addDays(toDay, 1), "00:00", tz)!;
  const now = new Date();

  const entries = await db
    .select({ userId: timeEntries.userId, name: users.name, clockIn: timeEntries.clockIn, clockOut: timeEntries.clockOut })
    .from(timeEntries)
    .innerJoin(users, eq(timeEntries.userId, users.id))
    .where(and(eq(timeEntries.businessId, owner.businessId), gte(timeEntries.clockIn, from), lt(timeEntries.clockIn, to)))
    .orderBy(asc(users.name));
  const membership = await db
    .select({ userId: crewMembers.userId, crew: crews.name, crewId: crews.id })
    .from(crewMembers)
    .innerJoin(crews, eq(crewMembers.crewId, crews.id))
    .where(eq(crews.businessId, owner.businessId));

  const people = new Map<number, { name: string; minutes: number; days: Set<string>; open: boolean }>();
  for (const e of entries) {
    const m = minutesBetween(e.clockIn, e.clockOut ?? now);
    const row = people.get(e.userId) ?? { name: e.name, minutes: 0, days: new Set<string>(), open: false };
    row.minutes += m;
    row.days.add(todayIn(tz, e.clockIn));
    if (!e.clockOut) row.open = true;
    people.set(e.userId, row);
  }
  const byPerson = [...people.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  const crewTotals = new Map<string, number>();
  for (const [userId, r] of byPerson) {
    const theirs = membership.filter((m) => m.userId === userId);
    for (const m of theirs.length ? theirs : [{ crew: "No crew" }]) crewTotals.set(m.crew, (crewTotals.get(m.crew) ?? 0) + r.minutes);
  }
  const total = byPerson.reduce((t, [, r]) => t + r.minutes, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Time</span>
          <h1>{hoursLabel(total)}</h1>
        </div>
        <form className="row tight" style={{ alignItems: "flex-end" }}>
          <label style={{ margin: 0 }}>
            From
            <input type="date" name="from" defaultValue={fromDay} />
          </label>
          <label style={{ margin: 0 }}>
            To
            <input type="date" name="to" defaultValue={toDay} />
          </label>
          <button className="secondary">Show</button>
        </form>
      </div>

      <div className="split">
        <section>
          <h2 className="label">By employee</h2>
          {byPerson.length === 0 ? (
            <p className="muted">No time in these days.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th className="num">Days</th>
                  <th className="num">Hours</th>
                </tr>
              </thead>
              <tbody>
                {byPerson.map(([id, r]) => (
                  <tr key={id}>
                    <td>
                      {r.name}
                      {r.open && <span className="hint"> still clocked in</span>}
                    </td>
                    <td className="num">{r.days.size}</td>
                    <td className="num">{hoursLabel(r.minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p style={{ marginTop: 16 }}>
            <a className="button secondary" href={`/owner/export/time.csv?from=${fromDay}&to=${toDay}`} download>
              Download timesheets
            </a>
          </p>
        </section>
        <aside className="rail">
          <section className="ruled">
            <h2 className="label">By crew</h2>
            {crewTotals.size === 0 ? (
              <p className="hint">Nothing yet.</p>
            ) : (
              <ul className="rail-list">
                {[...crewTotals.entries()]
                  .sort((a, b) => b[1] - a[1])
                  .map(([crew, m]) => (
                    <li key={crew} className="row between">
                      <span>{crew}</span>
                      <b className="num">{hoursLabel(m)}</b>
                    </li>
                  ))}
              </ul>
            )}
            <p className="hint">Each person&apos;s hours count toward the crews they&apos;re on now.</p>
          </section>
        </aside>
      </div>
    </>
  );
}
