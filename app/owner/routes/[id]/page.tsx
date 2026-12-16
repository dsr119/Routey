import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, crews, jobs, properties, routes, stops } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { dayLabel, minutesBetween, timeIn } from "@/lib/dates";
import { hasMapsKey } from "@/lib/geocode";
import {
  addStops,
  changeStop,
  deleteRoute,
  optimizeRoute,
  updateRouteEnds,
} from "@/app/actions/routes";
import ActionForm from "@/components/ActionForm";
import { FREQUENCY_LABELS } from "@/components/Fields";

const STATUS: Record<string, string> = {
  waiting: "Not started",
  on_site: "On site",
  done: "Done",
  not_done: "Couldn't finish",
};

export default async function RoutePage({ params }: { params: Promise<{ id: string }> }) {
  const owner = await requireRole("owner");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();

  const route = await db.query.routes.findFirst({
    where: and(eq(routes.id, id), eq(routes.businessId, owner.businessId)),
  });
  if (!route) notFound();
  const crew = await db.query.crews.findFirst({ where: eq(crews.id, route.crewId) });
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";

  const list = await db
    .select({
      id: stops.id,
      position: stops.position,
      status: stops.status,
      arrivedAt: stops.arrivedAt,
      doneAt: stops.doneAt,
      jobId: jobs.id,
      service: jobs.service,
      urgent: jobs.urgent,
      estimatedMinutes: jobs.estimatedMinutes,
      address: properties.address,
      mapped: properties.lat,
      clientId: clients.id,
      client: clients.name,
    })
    .from(stops)
    .innerJoin(jobs, eq(stops.jobId, jobs.id))
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .innerJoin(clients, eq(properties.clientId, clients.id))
    .where(eq(stops.routeId, route.id))
    .orderBy(asc(stops.position));

  const onRoute = new Set(list.map((s) => s.jobId));
  const available = (
    await db
      .select({
        id: jobs.id,
        service: jobs.service,
        frequency: jobs.frequency,
        urgent: jobs.urgent,
        address: properties.address,
        client: clients.name,
      })
      .from(jobs)
      .innerJoin(properties, eq(jobs.propertyId, properties.id))
      .innerJoin(clients, eq(properties.clientId, clients.id))
      .where(
        and(
          eq(jobs.businessId, owner.businessId),
          eq(jobs.active, true),
          eq(properties.active, true),
          eq(clients.active, true),
        ),
      )
      .orderBy(desc(jobs.urgent), asc(clients.name), asc(properties.address))
  ).filter((j) => !onRoute.has(j.id));

  const canDelete = list.every((s) => s.status === "waiting");
  const mapsOn = hasMapsKey();

  const finished = list.filter((s) => s.status === "done" || s.status === "not_done").length;

  return (
    <>
      <Link className="back" href={`/owner/routes?day=${route.day}`}>
        ← Routes for {dayLabel(route.day)}
      </Link>
      <div className="page-head">
        <div>
          <span className="eyebrow">{dayLabel(route.day)}</span>
          <h1>{crew?.name}</h1>
        </div>
        {list.length > 0 && (
          <div className="row">
            <Link className="button secondary" href={`/owner/routes/${route.id}/print`}>
              Print route
            </Link>
            <span className="display num" style={{ fontSize: "var(--fs-3)", fontWeight: 700 }}>
              {finished} of {list.length} done
            </span>
          </div>
        )}
      </div>

      <div className="split">
        <section aria-label="Stops">
          <div className="ruled" />
          {list.length === 0 ? (
            <p className="muted">No stops yet. Add some from the list on the right.</p>
          ) : (
            <ol className="stoplist">
              <li className="endpoint" aria-label="Start">
                <span className="n" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" fill="#15191c" /></svg>
                </span>
                <div className="muted">
                  <span className="eyebrow">Start</span>
                  {route.startAddress ?? "Not set"}
                </div>
                <span />
              </li>
              {list.map((s, i) => (
                <li key={s.id} className={s.status}>
                  <span className="n">{i + 1}</span>
                  <div>
                    <div className="who">
                      <Link href={`/owner/clients/${s.clientId}`}>{s.client}</Link>
                      {s.urgent && <span className="urgent"> Urgent</span>}
                    </div>
                    <div>{s.address}</div>
                    <div className="muted">
                      {s.service}
                      {s.estimatedMinutes ? `, about ${s.estimatedMinutes} min` : ""}
                      {s.mapped === null && mapsOn && <span className="error">, address not on map</span>}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <span className={`state ${s.status}`}>{STATUS[s.status]}</span>
                      {s.arrivedAt && (
                        <span className="muted num">
                          {" "}
                          {timeIn(tz, s.arrivedAt)}
                          {s.doneAt && ` to ${timeIn(tz, s.doneAt)}, ${minutesBetween(s.arrivedAt, s.doneAt)} min`}
                          {s.doneAt && s.estimatedMinutes && minutesBetween(s.arrivedAt, s.doneAt) > s.estimatedMinutes && (
                            <span className="over"> ({minutesBetween(s.arrivedAt, s.doneAt) - s.estimatedMinutes} over)</span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="moves">
                    <div className="row tight">
                      {(["up", "down"] as const).map((dir) => (
                        <form key={dir} action={changeStop} className="plain">
                          <input type="hidden" name="routeId" value={route.id} />
                          <input type="hidden" name="stopId" value={s.id} />
                          <input type="hidden" name="change" value={dir} />
                          <button
                            className="icon-btn"
                            aria-label={`Move ${s.client} ${dir}`}
                            disabled={dir === "up" ? i === 0 : i === list.length - 1}
                          >
                            {dir === "up" ? "▲" : "▼"}
                          </button>
                        </form>
                      ))}
                    </div>
                    {s.status === "waiting" && (
                      <form action={changeStop} className="plain">
                        <input type="hidden" name="routeId" value={route.id} />
                        <input type="hidden" name="stopId" value={s.id} />
                        <input type="hidden" name="change" value="remove" />
                        <button className="link danger" aria-label={`Remove ${s.client}`}>
                          Remove
                        </button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
              <li className="endpoint" aria-label="End">
                <span className="n" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" fill="#15191c" /></svg>
                </span>
                <div className="muted">
                  <span className="eyebrow">End</span>
                  {route.endAddress ?? "Not set"}
                </div>
                <span />
              </li>
            </ol>
          )}
        </section>

        <aside className="rail">
          {list.length > 1 && (
            <section style={{ marginBottom: 24 }}>
              <ActionForm action={optimizeRoute} submit="Optimize order" keep buttonClass="big">
                <input type="hidden" name="routeId" value={route.id} />
                <p className="hint">
                  {mapsOn
                    ? "Puts stops in the shortest driving order. Urgent stops stay first."
                    : "Optimize will work once a Google Maps key is added."}
                </p>
              </ActionForm>
            </section>
          )}

          <section className="ruled">
            <h2 className="label">Add stops</h2>
            {available.length === 0 ? (
              <p className="muted">
                Every active job is already on this route. Add services on a <Link href="/owner/clients">client</Link>{" "}
                page.
              </p>
            ) : (
              <ActionForm action={addStops} submit="Add checked stops">
                <input type="hidden" name="routeId" value={route.id} />
                <div className="picklist">
                  {available.map((j) => (
                    <label key={j.id} className="check">
                      <input type="checkbox" name="jobId" value={j.id} />
                      <span>
                        <b>{j.client}</b>
                        {j.urgent && <span className="urgent"> Urgent</span>}
                        <br />
                        {j.address}
                        <br />
                        <span className="hint">
                          {j.service}, {FREQUENCY_LABELS[j.frequency].toLowerCase()}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </ActionForm>
            )}
          </section>

          <section className="ruled">
            <h2 className="label">Start and end</h2>
            <ActionForm action={updateRouteEnds} submit="Save" keep secondary>
              <input type="hidden" name="routeId" value={route.id} />
              <label>
                Start
                <input name="startAddress" defaultValue={route.startAddress ?? ""} />
              </label>
              <label>
                End
                <input name="endAddress" defaultValue={route.endAddress ?? ""} />
              </label>
            </ActionForm>
            <p className="hint" style={{ marginTop: 8 }}>
              New routes start from the address on the <Link href="/owner/settings">Settings</Link> page.
            </p>
          </section>

          {canDelete && (
            <form action={deleteRoute} className="ruled">
              <input type="hidden" name="routeId" value={route.id} />
              <button className="link danger">Delete this route</button>
            </form>
          )}
        </aside>
      </div>
    </>
  );
}
