import Link from "next/link";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { businesses, crews, photos, receipts, routes, timeEntries, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { addDays, dayLabel, hoursLabel, isDay, minutesBetween, timeIn, todayIn } from "@/lib/dates";
import { routeReport } from "@/lib/field";
import { formatCents } from "@/lib/money";
import { CATEGORY_LABELS } from "@/lib/receipts";
import PrintButton from "@/components/PrintButton";

const STATUS: Record<string, string> = { waiting: "Not started", on_site: "On site", done: "Done", not_done: "Couldn't finish" };

export default async function DayReport({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const today = todayIn(tz);
  const asked = (await searchParams).day;
  const day = isDay(asked) ? asked : today;
  const now = new Date();

  const routeIds = (
    await db
      .select({ id: routes.id })
      .from(routes)
      .innerJoin(crews, eq(routes.crewId, crews.id))
      .where(and(eq(routes.businessId, owner.businessId), eq(routes.day, day)))
      .orderBy(asc(crews.name))
  ).map((r) => r.id);
  const reports = (await Promise.all(routeIds.map(routeReport))).filter((r) => r !== null);
  const stopIds = reports.flatMap((r) => r.rows.map((s) => s.id));
  const stopPhotos = stopIds.length
    ? await db.select({ id: photos.id, stopId: photos.stopId }).from(photos).where(inArray(photos.stopId, stopIds))
    : [];

  const from = new Date(`${addDays(day, -1)}T00:00:00Z`);
  const to = new Date(`${addDays(day, 2)}T00:00:00Z`);
  const time = (
    await db
      .select({ name: users.name, clockIn: timeEntries.clockIn, clockOut: timeEntries.clockOut })
      .from(timeEntries)
      .innerJoin(users, eq(timeEntries.userId, users.id))
      .where(eq(timeEntries.businessId, owner.businessId))
      .orderBy(asc(users.name), asc(timeEntries.clockIn))
  ).filter((t) => t.clockIn >= from && t.clockIn < to && todayIn(tz, t.clockIn) === day);
  const spent = await db
    .select({ amountCents: receipts.amountCents, category: receipts.category, note: receipts.note, name: users.name })
    .from(receipts)
    .innerJoin(users, eq(receipts.userId, users.id))
    .where(and(eq(receipts.businessId, owner.businessId), eq(receipts.spentOn, day)));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{dayLabel(day)}</h1>
        </div>
        <nav className="dayswitch no-print" aria-label="Pick a day">
          <Link className="button secondary" href={`/owner/reports?day=${addDays(day, -1)}`} aria-label="Day before">
            ←
          </Link>
          {day !== today && (
            <Link className="button secondary" href="/owner/reports">
              Today
            </Link>
          )}
          <Link className="button secondary" href={`/owner/reports?day=${addDays(day, 1)}`} aria-label="Next day">
            →
          </Link>
          <PrintButton label="Print" />
        </nav>
      </div>

      {reports.length === 0 && <p className="ruled muted">No routes on this day.</p>}
      {reports.map((r) => {
        const done = r.rows.filter((s) => s.status === "done");
        const est = done.reduce((t, s) => t + (s.estimate ?? 0), 0);
        const actual = done.reduce((t, s) => t + (s.actual ?? 0), 0);
        return (
          <section key={r.route.id} className="ruled">
            <div className="row between">
              <h2 style={{ margin: 0 }}>
                <Link href={`/owner/routes/${r.route.id}`}>{r.crew?.name}</Link>
              </h2>
              <span className="num">
                <b>
                  {done.length} of {r.rows.length} done
                </b>{" "}
                &middot; {actual} min on site, estimated {est}
                {est > 0 && actual > est && <span className="over"> ({actual - est} over)</span>}
              </span>
            </div>
            <div className="scroll">
              <table className="cards" style={{ marginTop: 8 }}>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Stop</th>
                    <th>Status</th>
                    <th>Time</th>
                    <th className="num">Est.</th>
                    <th className="num">Actual</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((s, i) => (
                    <tr key={s.id}>
                      <td data-label="#" className="num">
                        {i + 1}
                      </td>
                      <td data-label="Stop" className="wide">
                        <b>{s.client}</b>
                        <div className="hint">
                          {s.service}, {s.address}
                        </div>
                        {s.extra && <div className="over">Extra work: {s.extra}</div>}
                        {s.reason && <div className="error">Why not: {s.reason}</div>}
                        {s.notes.map((n, k) => (
                          <div key={k}>Note: {n}</div>
                        ))}
                        {stopPhotos.some((p) => p.stopId === s.id) && (
                          <div className="hint">{stopPhotos.filter((p) => p.stopId === s.id).length} photo(s) on the client page</div>
                        )}
                      </td>
                      <td data-label="Status">
                        <span className={`state ${s.status}`}>{STATUS[s.status]}</span>
                      </td>
                      <td data-label="Time" className="nowrap">
                        {s.arrivedAt ? timeIn(tz, s.arrivedAt) : ""}
                        {s.doneAt ? `–${timeIn(tz, s.doneAt)}` : ""}
                      </td>
                      <td data-label="Est." className="num">
                        {s.estimate ?? ""}
                      </td>
                      <td data-label="Actual" className="num">
                        {s.actual !== null ? (
                          <span className={s.estimate && s.actual > s.estimate ? "over" : ""}>{s.actual}</span>
                        ) : s.status === "on_site" && s.arrivedAt ? (
                          `${minutesBetween(s.arrivedAt, now)} so far`
                        ) : (
                          ""
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      <div className="grid" style={{ marginTop: 8 }}>
        <section className="ruled half">
          <h2 className="label">Hours</h2>
          {time.length === 0 ? (
            <p className="muted">Nobody clocked in.</p>
          ) : (
            <table>
              <tbody>
                {time.map((t, i) => (
                  <tr key={i}>
                    <td>{t.name}</td>
                    <td className="num">
                      {timeIn(tz, t.clockIn)} – {t.clockOut ? timeIn(tz, t.clockOut) : "still in"}
                    </td>
                    <td className="num">{hoursLabel(minutesBetween(t.clockIn, t.clockOut ?? now))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="ruled half">
          <h2 className="label">Receipts</h2>
          {spent.length === 0 ? (
            <p className="muted">None.</p>
          ) : (
            <table>
              <tbody>
                {spent.map((x, i) => (
                  <tr key={i}>
                    <td>{x.name}</td>
                    <td>
                      {CATEGORY_LABELS[x.category]}
                      {x.note && <span className="hint"> {x.note}</span>}
                    </td>
                    <td className="money">{formatCents(x.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}
