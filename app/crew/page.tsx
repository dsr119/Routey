import { requireRole } from "@/lib/auth";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { photos } from "@/db/schema";
import { crewChecklists, openTimeEntry, todaysRoutes } from "@/lib/crew";
import { dayLabel, minutesBetween, timeIn } from "@/lib/dates";
import { directionsThrough, directionsTo } from "@/lib/maps-links";
import { addNote, arrive, clockIn, clockOut, couldNotFinish, finish, toggleCheck } from "@/app/actions/crew";
import ActionForm from "@/components/ActionForm";
import PhotoPicker, { PhotoStrip } from "@/components/PhotoPicker";
import RouteLine from "@/components/RouteLine";

export default async function CrewHome() {
  const user = await requireRole("employee");
  const entry = await openTimeEntry(user.id);
  const { tz, day, routes } = await todaysRoutes(user);
  const now = new Date();
  const worked = entry ? minutesBetween(entry.clockIn, now) : 0;
  const lists = await crewChecklists(user, day);
  const propertyIds = [...new Set(routes.flatMap((r) => r.stops.map((s) => s.propertyId)))];
  const propertyPhotos = propertyIds.length
    ? await db
        .select({ id: photos.id, propertyId: photos.propertyId })
        .from(photos)
        .where(and(inArray(photos.propertyId, propertyIds), eq(photos.kind, "property")))
    : [];
  const photosFor = (propertyId: number) =>
    propertyPhotos.filter((p) => p.propertyId === propertyId).map((p) => p.id);

  return (
    <>
      <div className="clockbar">
        {entry ? (
          <>
            <span>
              <span className="clock-dot" aria-hidden="true" />
              Clocked in <b>{timeIn(tz, entry.clockIn)}</b>{" "}
              <span className="num muted">
                ({Math.floor(worked / 60)}h {worked % 60}m)
              </span>
            </span>
            <form action={clockOut}>
              <button className="secondary small">Clock out</button>
            </form>
          </>
        ) : (
          <span className="muted">{dayLabel(day)}</span>
        )}
      </div>

      {!entry && (
        <form action={clockIn} style={{ marginBottom: 24 }}>
          <button className="big">Clock in</button>
        </form>
      )}

      {lists.map(({ crew, items }) => {
        const left = items.filter((i) => !i.done).length;
        return (
          <details key={crew.id} className="checklist" open={left > 0}>
            <summary>
              {crew.name} checklist{" "}
              <span className="hint">{left === 0 ? "all done" : `${left} of ${items.length} left`}</span>
            </summary>
            <ul>
              {items.map((i) => (
                <li key={i.id}>
                  <form action={toggleCheck}>
                    <input type="hidden" name="itemId" value={i.id} />
                    <input type="hidden" name="crewId" value={crew.id} />
                    <button className="checkrow" aria-pressed={i.done}>
                      <span className="box-mark" aria-hidden="true">
                        {i.done ? "✓" : ""}
                      </span>
                      {i.text}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        );
      })}

      {routes.length === 0 && (
        <div className="ruled">
          <h1 style={{ fontSize: "var(--fs-3)" }}>No route today</h1>
          <p>Nothing is planned for your crew. Check with the owner.</p>
        </div>
      )}

      {routes.map((route) => {
        const left = route.stops.filter((s) => s.status === "waiting" || s.status === "on_site");
        const finished = route.stops.filter((s) => s.status === "done" || s.status === "not_done");
        const current = route.stops.find((s) => s.status === "on_site");
        // The stop to show big: the one they're at, or else the next one.
        const focus = current ?? left[0];
        const upcoming = left.filter((s) => s !== focus);
        const number = (id: number) => route.stops.findIndex((s) => s.id === id) + 1;
        const fullRoute = directionsThrough(
          left.map((s) => s.address),
          route.endAddress,
        );
        return (
          <section key={route.id} aria-labelledby={`route-${route.id}`}>
            <div className="route-head">
              <h1 id={`route-${route.id}`}>{route.crew}</h1>
              <span className="count">
                {finished.length}/{route.stops.length}
              </span>
            </div>
            <RouteLine
              label={`${route.crew}: ${finished.length} of ${route.stops.length} stops done`}
              stops={route.stops.map((s) => ({ status: s.status, name: s.client }))}
            />

            {!focus && route.stops.length > 0 && (
              <div className="notice">
                <b>Route finished.</b> Nice work. Clock out when you&apos;re back.
              </div>
            )}

            {focus && (
              <article className={`current ${current ? "" : "next"}`} aria-label="Current stop">
                <div className="stopno">
                  {current ? "You're here" : "Up next"} &middot; Stop {number(focus.id)} of {route.stops.length}
                  {focus.urgent && <span className="urgent"> &middot; Urgent</span>}
                </div>
                <h2>{focus.client}</h2>
                <div className="addr">{focus.address}</div>
                <div>
                  <b>{focus.service}</b>
                  {focus.estimatedMinutes ? <span className="muted">, about {focus.estimatedMinutes} min</span> : ""}
                </div>
                {current?.arrivedAt && (
                  <div className="since">
                    On site since {timeIn(tz, current.arrivedAt)} ({minutesBetween(current.arrivedAt, now)} min)
                  </div>
                )}
                {focus.description && <div className="work">{focus.description}</div>}
                <PhotoStrip ids={photosFor(focus.propertyId)} label={`${focus.client} property`} />

                <p style={{ margin: "16px 0 0" }}>
                  <a className="button secondary" href={directionsTo(focus.address)} target="_blank" rel="noreferrer" style={{ width: "100%" }}>
                    Directions
                  </a>
                </p>

                <details style={{ marginTop: 8 }}>
                  <summary>Note for the owner</summary>
                  <ActionForm action={addNote} submit="Send note" secondary>
                    <input type="hidden" name="stopId" value={focus.id} />
                    <label>
                      What did you notice? <span className="hint">Like a broken gutter or toys on the lawn</span>
                      <textarea name="body" rows={2} />
                    </label>
                    <PhotoPicker />
                  </ActionForm>
                </details>

                {!current && !entry && <p className="muted" style={{ margin: "12px 0 0" }}>Clock in to start.</p>}

                {!current && entry && (
                  <ActionForm action={arrive} submit="Arrived" keep thumb>
                    <input type="hidden" name="stopId" value={focus.id} />
                  </ActionForm>
                )}

                {current && (
                  <>
                    <ActionForm action={finish} submit="Done" keep thumb>
                      <input type="hidden" name="stopId" value={current.id} />
                      <label style={{ marginTop: 16 }}>
                        Extra work done? <span className="hint">Optional. The owner will price it.</span>
                        <textarea name="extraWork" rows={2} />
                      </label>
                    </ActionForm>
                    <details style={{ marginTop: 8 }}>
                      <summary>Couldn&apos;t finish this one</summary>
                      <ActionForm action={couldNotFinish} submit="Send to owner" keep buttonClass="danger">
                        <input type="hidden" name="stopId" value={current.id} />
                        <label>
                          Why?
                          <textarea name="reason" rows={2} required />
                        </label>
                        <PhotoPicker />
                      </ActionForm>
                    </details>
                  </>
                )}
              </article>
            )}

            {upcoming.length > 0 && (
              <>
                <h2 className="label">Still to do ({upcoming.length})</h2>
                <ol className="upnext">
                  {upcoming.map((s) => (
                    <li key={s.id}>
                      <span className="n">{number(s.id)}</span>
                      <div>
                        <div className="who">
                          <b>{s.client}</b>
                          {s.urgent && <span className="urgent"> Urgent</span>}
                        </div>
                        <a className="addr" href={directionsTo(s.address)} target="_blank" rel="noreferrer">
                          {s.address}
                        </a>
                        <div className="muted">
                          {s.service}
                          {s.estimatedMinutes ? `, about ${s.estimatedMinutes} min` : ""}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
                {fullRoute && (
                  <p style={{ marginTop: 16 }}>
                    <a className="button secondary" href={fullRoute} target="_blank" rel="noreferrer" style={{ width: "100%" }}>
                      Open the rest of the route in Google Maps
                    </a>
                  </p>
                )}
              </>
            )}

            {finished.length > 0 && (
              <details style={{ marginTop: 16 }}>
                <summary>Finished ({finished.length})</summary>
                <ol className="upnext">
                  {finished.map((s) => (
                    <li key={s.id} className="done">
                      <span className="n">{number(s.id)}</span>
                      <div>
                        <div className="who">{s.client}</div>
                        <div className="muted">
                          {s.status === "not_done" ? (
                            <span className="state not_done">Couldn&apos;t finish</span>
                          ) : (
                            <>
                              <span className="state done">Done</span>
                              {s.arrivedAt && s.doneAt && `, ${minutesBetween(s.arrivedAt, s.doneAt)} min`}
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </section>
        );
      })}
    </>
  );
}
