import Link from "next/link";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { clients, crewNotes, crews, invoices, jobs, problemReports, properties, routes, stops, timeEntries, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { businessTimezone } from "@/lib/crew";
import { dayLabel, minutesBetween, timeIn, todayIn } from "@/lib/dates";
import RouteLine, { RouteKey } from "@/components/RouteLine";

export default async function OwnerToday() {
  const owner = await requireRole("owner");
  const tz = await businessTimezone(owner.businessId);
  const day = todayIn(tz);
  const now = new Date();

  const clockedIn = await db
    .select({ name: users.name, clockIn: timeEntries.clockIn })
    .from(timeEntries)
    .innerJoin(users, eq(timeEntries.userId, users.id))
    .where(and(eq(timeEntries.businessId, owner.businessId), isNull(timeEntries.clockOut)))
    .orderBy(asc(users.name));

  const todayStops = await db
    .select({
      routeId: routes.id,
      crew: crews.name,
      position: stops.position,
      status: stops.status,
      arrivedAt: stops.arrivedAt,
      doneAt: stops.doneAt,
      extraWorkNote: stops.extraWorkNote,
      notDoneReason: stops.notDoneReason,
      client: clients.name,
      clientId: clients.id,
      address: properties.address,
      estimatedMinutes: jobs.estimatedMinutes,
      invoiceId: invoices.id,
      invoiceStatus: invoices.status,
    })
    .from(stops)
    .innerJoin(routes, eq(stops.routeId, routes.id))
    .innerJoin(crews, eq(routes.crewId, crews.id))
    .innerJoin(jobs, eq(stops.jobId, jobs.id))
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .innerJoin(clients, eq(properties.clientId, clients.id))
    .leftJoin(invoices, eq(invoices.stopId, stops.id))
    .where(and(eq(routes.businessId, owner.businessId), eq(routes.day, day)))
    .orderBy(asc(crews.name), asc(stops.position));

  const notes = await db
    .select({ id: crewNotes.id, body: crewNotes.body, who: users.name, clientId: clients.id, client: clients.name })
    .from(crewNotes)
    .innerJoin(users, eq(crewNotes.userId, users.id))
    .innerJoin(properties, eq(crewNotes.propertyId, properties.id))
    .innerJoin(clients, eq(properties.clientId, clients.id))
    .where(and(eq(crewNotes.businessId, owner.businessId), isNull(crewNotes.seenAt)))
    .orderBy(desc(crewNotes.createdAt))
    .limit(10);
  const problems = await db
    .select({ id: problemReports.id, body: problemReports.body, clientId: clients.id, client: clients.name })
    .from(problemReports)
    .innerJoin(clients, eq(problemReports.clientId, clients.id))
    .where(and(eq(problemReports.businessId, owner.businessId), isNull(problemReports.resolvedAt)))
    .orderBy(desc(problemReports.createdAt))
    .limit(10);

  const routeIds = [...new Set(todayStops.map((s) => s.routeId))];
  const needsLook = todayStops.filter(
    (s) => (s.extraWorkNote && s.invoiceStatus === "draft") || s.status === "not_done",
  );

  const hm = (from: Date) => {
    const m = minutesBetween(from, now);
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Today</span>
          <h1>{dayLabel(day)}</h1>
        </div>
        {routeIds.length > 0 && <RouteKey />}
      </div>

      <div className="split">
        <section aria-label="Routes">
          {routeIds.length === 0 && (
            <div className="ruled">
              <p>No routes today.</p>
              <Link className="button" href="/owner/routes">
                Plan a route
              </Link>
            </div>
          )}
          {routeIds.map((id) => {
            const list = todayStops.filter((s) => s.routeId === id);
            const finished = list.filter((s) => s.status === "done" || s.status === "not_done").length;
            const here = list.find((s) => s.status === "on_site");
            const next = list.find((s) => s.status === "waiting");
            const onSite = here?.arrivedAt ? minutesBetween(here.arrivedAt, now) : 0;
            const over = here?.estimatedMinutes ? onSite - here.estimatedMinutes : 0;
            return (
              <article key={id} className="crewline">
                <div className="row between">
                  <h2>
                    <Link href={`/owner/routes/${id}`}>{list[0].crew}</Link>
                  </h2>
                  <span className="count">
                    {finished} of {list.length} done
                  </span>
                </div>
                <RouteLine
                  label={`${list[0].crew} route`}
                  stops={list.map((s) => ({ status: s.status, name: s.client }))}
                />
                {here && here.arrivedAt ? (
                  <p className="now">
                    <span>
                      <b>Now at {here.client}</b>, {here.address}.{" "}
                      <span className="num">{onSite} min</span>
                      {here.estimatedMinutes ? (
                        over > 0 ? (
                          <span className="over"> ({over} over the {here.estimatedMinutes} min estimate)</span>
                        ) : (
                          <span className="muted"> of about {here.estimatedMinutes}</span>
                        )
                      ) : null}
                    </span>
                  </p>
                ) : next ? (
                  <p className="muted">
                    {finished === 0 ? "First stop" : "Heading to"}: {next.client}, {next.address}
                  </p>
                ) : (
                  <p className="muted">Route finished.</p>
                )}
              </article>
            );
          })}
        </section>

        <aside className="rail">
          {needsLook.length + notes.length + problems.length > 0 && (
            <section>
              <h2 className="label">Needs a look ({needsLook.length + notes.length + problems.length})</h2>
              <ul className="rail-list attention-list">
                {problems.map((p) => (
                  <li key={`p${p.id}`} className="problem">
                    <Link href={`/owner/clients/${p.clientId}#problems`}>
                      <b>{p.client}</b>
                    </Link>
                    <div>Reported a problem: &ldquo;{p.body}&rdquo;</div>
                  </li>
                ))}
                {notes.map((n) => (
                  <li key={`n${n.id}`}>
                    <Link href={`/owner/clients/${n.clientId}#notes`}>
                      <b>{n.client}</b>
                    </Link>
                    <div>
                      {n.who} noted: &ldquo;{n.body}&rdquo;
                    </div>
                  </li>
                ))}
                {needsLook.map((s, i) => (
                  <li key={i} className={s.status === "not_done" ? "problem" : ""}>
                    <Link href={`/owner/clients/${s.clientId}`}>
                      <b>{s.client}</b>
                    </Link>
                    <div>
                      {s.status === "not_done" ? (
                        <>Couldn&apos;t finish: &ldquo;{s.notDoneReason}&rdquo;</>
                      ) : (
                        <>
                          Extra work to price: &ldquo;{s.extraWorkNote}&rdquo;{" "}
                          <Link href={`/owner/invoices/${s.invoiceId}`}>Price it</Link>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="ruled">
            <h2 className="label">Clocked in ({clockedIn.length})</h2>
            {clockedIn.length === 0 ? (
              <p className="muted">Nobody is clocked in.</p>
            ) : (
              <ul className="rail-list">
                {clockedIn.map((c) => (
                  <li key={c.name} className="row between">
                    <span>{c.name}</span>
                    <span className="num muted">
                      since {timeIn(tz, c.clockIn)} &middot; {hm(c.clockIn)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
