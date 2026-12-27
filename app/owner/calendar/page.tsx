import Link from "next/link";
import { and, asc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, businesses, crews, jobs, routes, stops, timeSlots } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { bookingLink, monthDays, thisMonth } from "@/lib/booking";
import { addDays, atLocal, todayIn } from "@/lib/dates";
import { fallsOn } from "@/lib/schedule-rules";
import {
  addSlots,
  cancelAppointment,
  clearOpenSlots,
  estimateFromAppointment,
  removeSlot,
  setBooking,
} from "@/app/actions/booking";
import ActionForm from "@/components/ActionForm";

const WEEK_HEAD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function shiftMonth(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export default async function Calendar({ searchParams }: { searchParams: Promise<{ month?: string; day?: string }> }) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const p = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(p.month ?? "") ? p.month! : thisMonth(tz);
  const today = todayIn(tz);
  const days = monthDays(month);
  const from = atLocal(days[0], "00:00", tz)!;
  const to = atLocal(addDays(days[days.length - 1], 1), "00:00", tz)!;
  const picked = p.day && p.day.startsWith(month) ? p.day : days.includes(today) ? today : days[0];

  const routeRows = await db
    .select({
      day: routes.day,
      crew: crews.name,
      id: routes.id,
      stopCount: sql<number>`(select count(*)::int from ${stops} where ${stops.routeId} = ${routes.id})`,
    })
    .from(routes)
    .innerJoin(crews, eq(routes.crewId, crews.id))
    .where(and(eq(routes.businessId, owner.businessId), gte(routes.day, days[0]), lt(routes.day, addDays(days[days.length - 1], 1))))
    .orderBy(asc(crews.name));
  const slotRows = await db
    .select({
      slot: timeSlots,
      appt: appointments,
    })
    .from(timeSlots)
    .leftJoin(appointments, and(eq(appointments.slotId, timeSlots.id), isNull(appointments.canceledAt)))
    .where(and(eq(timeSlots.businessId, owner.businessId), gte(timeSlots.startsAt, from), lt(timeSlots.startsAt, to)))
    .orderBy(asc(timeSlots.startsAt));
  // Scheduled jobs that aren't on a route yet show as "to place".
  const jobRows = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.businessId, owner.businessId), eq(jobs.active, true)));
  const placed = new Set(
    routeRows.length
      ? (
          await db
            .select({ day: routes.day, jobId: stops.jobId })
            .from(stops)
            .innerJoin(routes, eq(stops.routeId, routes.id))
            .where(and(eq(routes.businessId, owner.businessId), gte(routes.day, days[0])))
        ).map((r) => `${r.day}:${r.jobId}`)
      : [],
  );

  const dayOf = (at: Date) => todayIn(tz, at);
  const time = (at: Date) =>
    at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).replace(":00", "");
  const info = (d: string) => {
    const r = routeRows.filter((x) => x.day === d);
    const s = slotRows.filter((x) => dayOf(x.slot.startsAt) === d);
    const toPlace = d >= today ? jobRows.filter((j) => j.crewId && fallsOn(j, d) && !placed.has(`${d}:${j.id}`)).length : 0;
    return {
      routes: r,
      stops: r.reduce((n, x) => n + x.stopCount, 0),
      booked: s.filter((x) => x.appt),
      open: s.filter((x) => !x.appt),
      toPlace,
    };
  };
  const lead = (new Date(`${days[0]}T12:00:00Z`).getUTCDay() + 6) % 7;
  const sel = info(picked);
  const monthName = new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const pickedLabel = new Date(`${picked}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Calendar</span>
          <h1>{monthName}</h1>
        </div>
        <nav className="dayswitch" aria-label="Pick a month">
          <Link className="button secondary" href={`/owner/calendar?month=${shiftMonth(month, -1)}`} aria-label="Month before">
            ←
          </Link>
          {month !== thisMonth(tz) && (
            <Link className="button secondary" href="/owner/calendar">
              This month
            </Link>
          )}
          <Link className="button secondary" href={`/owner/calendar?month=${shiftMonth(month, 1)}`} aria-label="Next month">
            →
          </Link>
        </nav>
      </div>

      <div className="split">
        <div>
          <div className="cal">
            <div className="cal-row cal-head" aria-hidden="true">
              {WEEK_HEAD.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <div className="cal-body">
              {Array.from({ length: lead }).map((_, i) => (
                <span key={`b${i}`} className="cal-blank" aria-hidden="true" />
              ))}
              {days.map((d) => {
                const x = info(d);
                const n = Number(d.slice(8));
                return (
                  <Link
                    key={d}
                    href={`/owner/calendar?month=${month}&day=${d}`}
                    className={`cal-day${d === today ? " today" : ""}${d === picked ? " picked" : ""}${d < today ? " past" : ""}`}
                    aria-current={d === picked ? "date" : undefined}
                    aria-label={`${d}: ${x.stops} stops, ${x.booked.length} visits booked, ${x.open.length} open times`}
                  >
                    <span className="cal-n">{n}</span>
                    {x.stops > 0 && <span className="cal-line">{x.stops} stops</span>}
                    {x.booked.length > 0 && <span className="cal-line visit">{x.booked.length} visit{x.booked.length === 1 ? "" : "s"}</span>}
                    {x.open.length > 0 && <span className="cal-line open">{x.open.length} open</span>}
                    {x.toPlace > 0 && <span className="cal-line place">{x.toPlace} to place</span>}
                  </Link>
                );
              })}
            </div>
          </div>
          <p className="hint cal-key">
            <span className="cal-line">Stops</span> on routes &middot; <span className="cal-line visit">Visits</span> booked for
            estimates &middot; <span className="cal-line open">Open</span> times clients can book &middot;{" "}
            <span className="cal-line place">To place</span> scheduled jobs not on a route yet
          </p>

          <section className="ruled" aria-live="polite">
            <h2>{pickedLabel}</h2>
            {sel.routes.length === 0 && sel.booked.length === 0 && sel.open.length === 0 && sel.toPlace === 0 && (
              <p className="muted">Nothing on this day.</p>
            )}
            {(sel.routes.length > 0 || sel.toPlace > 0) && (
              <>
                <h3 className="label">Routes</h3>
                <ul className="rail-list">
                  {sel.routes.map((r) => (
                    <li key={r.id} className="row between">
                      <Link href={`/owner/routes/${r.id}`}>{r.crew}</Link>
                      <span className="num">{r.stopCount} stops</span>
                    </li>
                  ))}
                  {sel.toPlace > 0 && (
                    <li>
                      {sel.toPlace} scheduled job{sel.toPlace === 1 ? " isn't" : "s aren't"} on a route yet.{" "}
                      <Link href={`/owner/routes?day=${picked}`}>Fill routes</Link>
                    </li>
                  )}
                </ul>
              </>
            )}
            {sel.booked.length > 0 && (
              <>
                <h3 className="label">Estimate visits</h3>
                <ul className="rail-list">
                  {sel.booked.map(({ slot, appt }) => (
                    <li key={slot.id} className="visit-item">
                      <div className="row between">
                        <b>
                          {time(slot.startsAt)} &middot; {appt!.name}
                        </b>
                        <span className="hint">{slot.minutes} min</span>
                      </div>
                      <div>{appt!.address}</div>
                      <div className="hint">
                        {[appt!.phone, appt!.email].filter(Boolean).join(" · ")}
                        {appt!.note && <> &middot; &ldquo;{appt!.note}&rdquo;</>}
                      </div>
                      <div className="row tight" style={{ marginTop: 8 }}>
                        <form action={estimateFromAppointment} className="plain">
                          <input type="hidden" name="appointmentId" value={appt!.id} />
                          <button className="secondary">{appt!.estimateId ? "Open estimate" : "Start estimate"}</button>
                        </form>
                        <details className="pop">
                          <summary className="link danger">Cancel visit</summary>
                          <form action={cancelAppointment} className="pop-panel">
                            <input type="hidden" name="appointmentId" value={appt!.id} />
                            <label className="check">
                              <input type="checkbox" name="tell" defaultChecked={!!appt!.email} disabled={!appt!.email} /> Email{" "}
                              {appt!.name.split(" ")[0]} that it&apos;s canceled
                            </label>
                            <button className="danger">Cancel this visit</button>
                          </form>
                        </details>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {sel.open.length > 0 && (
              <>
                <h3 className="label">Open times</h3>
                <ul className="slot-list">
                  {sel.open.map(({ slot }) => (
                    <li key={slot.id}>
                      <span className="num">{time(slot.startsAt)}</span>
                      <form action={removeSlot} className="plain">
                        <input type="hidden" name="slotId" value={slot.id} />
                        <button className="link danger" aria-label={`Remove ${time(slot.startsAt)}`}>
                          Remove
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>

        <aside className="rail">
          <section className="ruled">
            <h2 className="label">Open times for estimate visits</h2>
            <ActionForm action={addSlots} submit="Open these times">
              <div className="fields">
                <label>
                  Day
                  <input type="date" name="day" defaultValue={picked >= today ? picked : today} min={today} required />
                </label>
                <label className="short">
                  First visit
                  <input type="time" name="start" defaultValue="09:00" step={900} required />
                </label>
              </div>
              <div className="fields">
                <label>
                  Each visit
                  <select name="minutes" defaultValue="60">
                    <option value="30">30 min</option>
                    <option value="45">45 min</option>
                    <option value="60">1 hour</option>
                    <option value="90">1 hour 30</option>
                    <option value="120">2 hours</option>
                  </select>
                </label>
                <label className="short">
                  In a row
                  <input name="count" inputMode="numeric" defaultValue={3} />
                </label>
                <label className="short">
                  Weeks
                  <input name="weeks" inputMode="numeric" defaultValue={1} aria-describedby="weeks-hint" />
                </label>
              </div>
              <p className="hint" id="weeks-hint">
                Weeks repeats the same times on the same weekday.
              </p>
            </ActionForm>
            <form action={clearOpenSlots} style={{ marginTop: 8 }}>
              <button className="link danger">Remove every open time</button>
            </form>
          </section>

          <section className="ruled">
            <h2 className="label">Online booking</h2>
            <ActionForm action={setBooking} submit="Save" keep secondary>
              <label className="check">
                <input type="checkbox" name="on" defaultChecked={!!biz?.bookingToken} /> Let people book open times from a
                link
              </label>
              <label>
                Note on the booking page <span className="hint">Optional</span>
                <textarea name="note" rows={2} defaultValue={biz?.bookingNote ?? ""} placeholder="We cover Clifton Park and Halfmoon." />
              </label>
            </ActionForm>
            {biz?.bookingToken && (
              <label style={{ marginTop: 16 }}>
                Booking link
                <input readOnly value={bookingLink(biz.bookingToken)} className="mono" style={{ fontSize: "var(--fs-0)" }} />
              </label>
            )}
            <p className="hint">Put it on your website or in your email signature. Logged-in clients see it on their page too.</p>
          </section>
        </aside>
      </div>
    </>
  );
}
