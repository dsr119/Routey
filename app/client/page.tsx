import Link from "next/link";
import { and, asc, desc, eq, gt, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, invoices, jobs, problemReports, properties, routes, stops } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { businessTimezone } from "@/lib/crew";
import { dayLabel, timeIn, todayIn } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { stopsAway } from "@/lib/routing";
import { STATUS_LABELS } from "@/components/InvoiceView";
import ActionForm from "@/components/ActionForm";
import PhotoPicker from "@/components/PhotoPicker";
import { reportProblem, setOnTheWayEmails } from "@/app/actions/client";

// What the client sees for one visit today: a big figure and a line under it.
function visitStatus(
  stop: { status: string; doneAt: Date | null },
  away: number | null,
  tz: string,
): { big: string; word: boolean; sub: string } {
  if (stop.status === "on_site") return { big: "Here now", word: true, sub: "Your crew is working at your property." };
  if (stop.status === "done")
    return { big: "Done", word: true, sub: stop.doneAt ? `Finished at ${timeIn(tz, stop.doneAt)}.` : "Finished today." };
  if (stop.status === "not_done")
    return { big: "Not today", word: true, sub: "We couldn't finish today. We'll be in touch." };
  if (away === 0) return { big: "Next", word: true, sub: "Your crew is headed to you now." };
  return { big: String(away ?? "?"), word: false, sub: away === 1 ? "stop away" : "stops away" };
}

export default async function ClientHome() {
  const user = await requireRole("client");
  if (!user.clientId) return <p>This login isn&apos;t linked to a client. Contact us.</p>;
  const tz = await businessTimezone(user.businessId);
  const today = todayIn(tz);
  const bookingToken = (await db.query.businesses.findFirst({ where: eq(businesses.id, user.businessId) }))?.bookingToken;

  const myStops = await db
    .select({
      id: stops.id,
      routeId: stops.routeId,
      status: stops.status,
      doneAt: stops.doneAt,
      day: routes.day,
      service: jobs.service,
      address: properties.address,
    })
    .from(stops)
    .innerJoin(routes, eq(stops.routeId, routes.id))
    .innerJoin(jobs, eq(stops.jobId, jobs.id))
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .where(
      and(
        eq(properties.clientId, user.clientId),
        eq(stops.businessId, user.businessId),
        eq(routes.day, today),
      ),
    )
    .orderBy(asc(properties.address));

  // Every stop on the routes that visit this client today, to count stops ahead.
  // Only counts leave this page; other clients' names and addresses never do.
  const routeIds = [...new Set(myStops.map((s) => s.routeId))];
  const routeStops = routeIds.length
    ? await db
        .select({ id: stops.id, routeId: stops.routeId, position: stops.position, status: stops.status })
        .from(stops)
        .where(inArray(stops.routeId, routeIds))
    : [];

  const [next] = await db
    .select({ day: routes.day })
    .from(stops)
    .innerJoin(routes, eq(stops.routeId, routes.id))
    .innerJoin(jobs, eq(stops.jobId, jobs.id))
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .where(and(eq(properties.clientId, user.clientId), gt(routes.day, today)))
    .orderBy(asc(routes.day))
    .limit(1);

  const myInvoices = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.clientId, user.clientId), ne(invoices.status, "draft")))
    .orderBy(desc(invoices.number));
  const unpaid = myInvoices.filter((i) => i.status === "sent");
  const me = await db.query.clients.findFirst({ where: eq(clients.id, user.clientId) });
  const myProperties = await db
    .select({ id: properties.id, address: properties.address })
    .from(properties)
    .where(and(eq(properties.clientId, user.clientId), eq(properties.active, true)))
    .orderBy(asc(properties.address));
  const reports = await db
    .select()
    .from(problemReports)
    .where(eq(problemReports.clientId, user.clientId))
    .orderBy(desc(problemReports.createdAt))
    .limit(5);
  const owed = unpaid.reduce((sum, i) => sum + i.totalCents, 0);

  return (
    <>
      <h1 className="eyebrow" style={{ margin: 0 }}>Hi {user.name}</h1>
      {myStops.length === 0 ? (
        <section className="status-card">
          <p className="bigsub" style={{ margin: 0 }}>No service today.</p>
          {next && <p className="muted" style={{ margin: "4px 0 0" }}>Next visit: {dayLabel(next.day)}.</p>}
        </section>
      ) : (
        myStops.map((s) => {
          const v = visitStatus(s, stopsAway(routeStops.filter((r) => r.routeId === s.routeId), s.id), tz);
          return (
            <section key={s.id} className={`status-card ${s.status}`} aria-live="polite">
              <div className="muted">
                Today &middot; {s.service} at {s.address}
              </div>
              {v.word ? <p className="bigword">{v.big}</p> : <p className="bignum">{v.big}</p>}
              <p className={v.word ? "" : "bigsub"} style={v.word ? { marginTop: 8 } : undefined}>
                {v.sub}
              </p>
            </section>
          );
        })
      )}
      {myStops.length > 0 && next && <p className="muted" style={{ marginTop: 12 }}>Next visit: {dayLabel(next.day)}.</p>}

      <h2 className="ruled label" style={{ marginTop: 40 }}>Invoices</h2>
      {unpaid.length > 0 && (
        <div className="owed">
          <span>
            You owe
            <br />
            <span className="figure">{formatCents(owed)}</span>
          </span>
          {unpaid.length === 1 && unpaid[0].payToken && (
            <Link className="button" href={`/pay/${unpaid[0].payToken}`}>
              Pay now
            </Link>
          )}
        </div>
      )}
      {myInvoices.length === 0 ? (
        <p className="muted">No invoices yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Date</th>
              <th className="money">Amount</th>
              <th className="right">
                <span className="sr-only">Status</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {myInvoices.map((inv) => (
              <tr key={inv.id}>
                <td>
                  {inv.payToken ? <Link href={`/pay/${inv.payToken}`}>#{inv.number}</Link> : `#${inv.number}`}
                </td>
                <td className="nowrap">
                  {(inv.sentAt ?? inv.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz })}
                </td>
                <td className="money">{formatCents(inv.totalCents)}</td>
                <td className="right">
                  {inv.status === "sent" && inv.payToken ? (
                    <Link className="button small" href={`/pay/${inv.payToken}`} aria-label={`Pay invoice ${inv.number}`}>
                      Pay
                    </Link>
                  ) : (
                    <span className={`state ${inv.status}`}>{STATUS_LABELS[inv.status]}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <section className="ruled" style={{ marginTop: 40 }}>
        <h2 style={{ marginTop: 0 }}>Something missed?</h2>
        <ActionForm action={reportProblem} submit="Send to us">
          {myProperties.length > 1 && (
            <label>
              Which property
              <select name="propertyId">
                {myProperties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.address}
                  </option>
                ))}
              </select>
            </label>
          )}
          {myProperties.length === 1 && <input type="hidden" name="propertyId" value={myProperties[0].id} />}
          <label>
            What happened?
            <textarea name="body" rows={3} required />
          </label>
          <PhotoPicker />
        </ActionForm>
        {reports.length > 0 && (
          <ul className="rail-list" style={{ marginTop: 16 }}>
            {reports.map((r) => (
              <li key={r.id}>
                <span className={`state ${r.resolvedAt ? "done" : "on_site"}`}>{r.resolvedAt ? "Taken care of" : "Open"}</span>{" "}
                <span className="hint">
                  {r.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz })}
                </span>
                <div>{r.body}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {bookingToken && (
        <section className="ruled" style={{ marginTop: 40 }}>
          <h2 style={{ marginTop: 0 }}>Need something else done?</h2>
          <p>Pick a time for us to come look and we&apos;ll send you an estimate.</p>
          <Link className="button secondary" href={`/book/${bookingToken}`}>
            Book an estimate visit
          </Link>
        </section>
      )}

      <section className="ruled" style={{ marginTop: 40 }}>
        <h2 className="label">Emails</h2>
        <form action={setOnTheWayEmails} className="row between">
          <input type="hidden" name="on" value={String(!me?.onTheWayEmails)} />
          <span>
            &ldquo;On the way&rdquo; emails are <b>{me?.onTheWayEmails ? "on" : "off"}</b>.
          </span>
          <button className="secondary small">{me?.onTheWayEmails ? "Turn off" : "Turn on"}</button>
        </form>
      </section>
    </>
  );
}
