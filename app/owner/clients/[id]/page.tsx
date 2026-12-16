import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, crewNotes, crews, estimates, invoices, jobs, photos, problemReports, properties, servicePlans, stops, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { hasMapsKey } from "@/lib/geocode";
import { formatCents } from "@/lib/money";
import {
  addJob,
  addProperty,
  clientLogin,
  updateClient,
  updateJob,
  updateProperty,
} from "@/app/actions/clients";
import { newInvoice } from "@/app/actions/invoices";
import { newEstimate } from "@/app/actions/estimates";
import { addPlan, forgetCard, setClientBilling, stopPlan } from "@/app/actions/billing";
import { ESTIMATE_LABELS } from "@/lib/estimates";
import { todayIn } from "@/lib/dates";
import { scheduleLabel } from "@/lib/schedule-rules";
import ActionForm from "@/components/ActionForm";
import PhotoPicker, { PhotoStrip } from "@/components/PhotoPicker";
import { addPropertyPhotos, markNoteSeen, removePhoto, resolveProblem } from "@/app/actions/field";
import { STATUS_LABELS } from "@/components/InvoiceView";
import { ClientFields, FREQUENCY_LABELS, JobFields } from "@/components/Fields";

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const owner = await requireRole("owner");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();

  const client = await db.query.clients.findFirst({
    where: and(eq(clients.id, id), eq(clients.businessId, owner.businessId)),
  });
  if (!client) notFound();

  const props = await db
    .select()
    .from(properties)
    .where(eq(properties.clientId, client.id))
    .orderBy(asc(properties.id));
  const propJobs = props.length
    ? await db
        .select()
        .from(jobs)
        .where(inArray(jobs.propertyId, props.map((p) => p.id)))
        .orderBy(asc(jobs.id))
    : [];
  const login = await db.query.users.findFirst({ where: eq(users.clientId, client.id) });
  const mapsOn = hasMapsKey();
  const propIds = props.map((p) => p.id);
  const pics = propIds.length
    ? await db
        .select({ id: photos.id, kind: photos.kind, propertyId: photos.propertyId, noteId: photos.noteId, problemReportId: photos.problemReportId, stopId: photos.stopId })
        .from(photos)
        .where(inArray(photos.propertyId, propIds))
    : [];
  const notes = propIds.length
    ? await db
        .select({ id: crewNotes.id, propertyId: crewNotes.propertyId, body: crewNotes.body, seenAt: crewNotes.seenAt, createdAt: crewNotes.createdAt, who: users.name })
        .from(crewNotes)
        .innerJoin(users, eq(crewNotes.userId, users.id))
        .where(inArray(crewNotes.propertyId, propIds))
        .orderBy(desc(crewNotes.createdAt))
        .limit(30)
    : [];
  const problems = await db
    .select()
    .from(problemReports)
    .where(eq(problemReports.clientId, client.id))
    .orderBy(desc(problemReports.createdAt))
    .limit(20);
  const problemPics = problems.length
    ? await db
        .select({ id: photos.id, problemReportId: photos.problemReportId })
        .from(photos)
        .where(inArray(photos.problemReportId, problems.map((p) => p.id)))
    : [];
  // Average minutes on site over the last visits, to compare with each job's estimate.
  const actuals = propJobs.length
    ? await db
        .select({
          jobId: stops.jobId,
          avg: sql<number>`round(avg(extract(epoch from (${stops.doneAt} - ${stops.arrivedAt})) / 60))::int`,
          visits: sql<number>`count(*)::int`,
        })
        .from(stops)
        .where(and(inArray(stops.jobId, propJobs.map((j) => j.id)), eq(stops.status, "done"), isNotNull(stops.arrivedAt)))
        .groupBy(stops.jobId)
    : [];
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const crewList = await db
    .select({ id: crews.id, name: crews.name })
    .from(crews)
    .where(and(eq(crews.businessId, owner.businessId), eq(crews.active, true)))
    .orderBy(asc(crews.name));
  const plans = await db
    .select()
    .from(servicePlans)
    .where(and(eq(servicePlans.clientId, client.id), eq(servicePlans.active, true)))
    .orderBy(asc(servicePlans.nextBillOn));
  const ests = await db
    .select()
    .from(estimates)
    .where(eq(estimates.clientId, client.id))
    .orderBy(desc(estimates.number))
    .limit(5);
  const today = todayIn(biz?.timezone ?? "America/New_York");
  const EVERY: Record<number, string> = { 1: "monthly", 2: "every 2 months", 3: "every 3 months", 6: "twice a year", 12: "yearly" };
  const dayLabel = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const dateOf = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const clientInvoices = await db
    .select()
    .from(invoices)
    .where(eq(invoices.clientId, client.id))
    .orderBy(desc(invoices.number));

  const owed = clientInvoices.filter((i) => i.status === "sent").reduce((t, i) => t + i.totalCents, 0);

  return (
    <>
      <Link className="back" href="/owner/clients">
        ← Clients
      </Link>
      <div className="page-head">
        <div>
          <span className="eyebrow">
            {props.length} propert{props.length === 1 ? "y" : "ies"}
            {!client.active && " · inactive"}
          </span>
          <h1>{client.name}</h1>
          {client.tags.length > 0 && (
            <span className="tags">
              {client.tags.map((t) => (
                <Link key={t} className="tag" href={`/owner/clients?tag=${encodeURIComponent(t)}`}>
                  {t}
                </Link>
              ))}
            </span>
          )}
        </div>
        <div className="row tight muted">
          {client.phone && <a href={`tel:${client.phone.replace(/[^0-9+]/g, "")}`}>{client.phone}</a>}
          {client.email && <a href={`mailto:${client.email}`}>{client.email}</a>}
          {client.email && (
            <Link className="button secondary" href={`/owner/clients/email?client=${client.id}`}>
              Email client
            </Link>
          )}
        </div>
      </div>

      <div className="split">
        <div>
          {props.length === 0 && <p className="muted">No properties yet. Add one below.</p>}
          {props.map((p) => {
            const list = propJobs.filter((j) => j.propertyId === p.id);
            return (
              <section key={p.id} className="ruled">
                <h2 style={{ marginTop: 0 }}>{p.address}</h2>
                {p.lat === null && mapsOn && <p className="error">Not found on the map. Check the address.</p>}
                {p.description && (
                  <p style={{ whiteSpace: "pre-wrap" }}>
                    <span className="label">For the crew</span>
                    {p.description}
                  </p>
                )}

                {list.length > 0 && (
                  <div className="svc-list">
                    <div className="svc-head" aria-hidden="true">
                      <span>Service</span>
                      <span>How often</span>
                      <span className="right">Price</span>
                      <span />
                    </div>
                    {list.map((j) => (
                      <details key={j.id} className={`svc ${j.active ? "" : "inactive"}`}>
                        <summary>
                          <span>
                            <b>{j.service}</b>
                            {j.urgent && <span className="urgent"> Urgent</span>}
                            {!j.active && <span className="hint"> inactive</span>}
                            {(() => {
                              const a = actuals.find((x) => x.jobId === j.id);
                              if (!j.estimatedMinutes && !a) return null;
                              return (
                                <span className="hint">
                                  {" "}
                                  &middot; {j.estimatedMinutes ? `est. ${j.estimatedMinutes} min` : "no estimate"}
                                  {a && (
                                    <span className={j.estimatedMinutes && a.avg > j.estimatedMinutes ? "over" : ""}>
                                      , actual {a.avg} avg over {a.visits}
                                    </span>
                                  )}
                                </span>
                              );
                            })()}
                          </span>
                          <span>
                            {j.crewId || j.startsOn
                              ? scheduleLabel({ ...j, crewName: crewList.find((c) => c.id === j.crewId)?.name })
                              : FREQUENCY_LABELS[j.frequency]}
                            {j.tags.length > 0 && <span className="tags"> {j.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span>}
                          </span>
                          <span className="money right">
                            {formatCents(j.priceCents)}
                            {!j.taxable && <span className="hint"> no tax</span>}
                          </span>
                          <span className="edit">Edit</span>
                        </summary>
                        <ActionForm action={updateJob} submit="Save" keep className="svc-form">
                          <input type="hidden" name="jobId" value={j.id} />
                          <JobFields j={j} editing crews={crewList} />
                        </ActionForm>
                      </details>
                    ))}
                  </div>
                )}

                <PhotoStrip
                  ids={pics.filter((x) => x.propertyId === p.id && x.kind === "property").map((x) => x.id)}
                  label={`Work photos for ${p.address}`}
                />

                {notes.some((n) => n.propertyId === p.id) && (
                  <div id="notes" style={{ marginTop: 16 }}>
                    <span className="label">From the crew</span>
                    <ul className="rail-list">
                      {notes
                        .filter((n) => n.propertyId === p.id)
                        .map((n) => (
                          <li key={n.id} className={n.seenAt ? "" : "unseen"}>
                            <div className="row between">
                              <span className="hint">
                                {n.who}, {dateOf(n.createdAt)}
                              </span>
                              {!n.seenAt && (
                                <form action={markNoteSeen} className="plain">
                                  <input type="hidden" name="noteId" value={n.id} />
                                  <button className="link">Mark read</button>
                                </form>
                              )}
                            </div>
                            <div>{n.body}</div>
                            <PhotoStrip ids={pics.filter((x) => x.noteId === n.id).map((x) => x.id)} label="Crew note" />
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                {pics.some((x) => x.propertyId === p.id && x.kind === "stop") && (
                  <div style={{ marginTop: 16 }}>
                    <span className="label">Photos from stops the crew couldn&apos;t finish</span>
                    <PhotoStrip
                      ids={pics.filter((x) => x.propertyId === p.id && x.kind === "stop").map((x) => x.id)}
                      label="Couldn't finish"
                    />
                  </div>
                )}

                <div className="row" style={{ gap: "0 24px" }}>
                  <details>
                    <summary>Work photos</summary>
                    <ActionForm action={addPropertyPhotos} submit="Add photos">
                      <input type="hidden" name="propertyId" value={p.id} />
                      <PhotoPicker label="Photos the crew should see" hint="Up to 4 at a time" />
                    </ActionForm>
                    {pics
                      .filter((x) => x.propertyId === p.id && x.kind === "property")
                      .map((x, i) => (
                        <form key={x.id} action={removePhoto} className="plain" style={{ display: "inline-block", marginRight: 16 }}>
                          <input type="hidden" name="photoId" value={x.id} />
                          <button className="link danger">Remove photo {i + 1}</button>
                        </form>
                      ))}
                  </details>
                  <details>
                    <summary>Add a service</summary>
                    <ActionForm action={addJob} submit="Add service">
                      <input type="hidden" name="propertyId" value={p.id} />
                      <JobFields crews={crewList} />
                    </ActionForm>
                  </details>
                  <details>
                    <summary>Edit property</summary>
                    <ActionForm action={updateProperty} submit="Save" keep>
                      <input type="hidden" name="propertyId" value={p.id} />
                      <label>
                        Address
                        <input name="address" defaultValue={p.address} required />
                      </label>
                      <label>
                        What the work involves
                        <textarea name="description" rows={3} defaultValue={p.description ?? ""} />
                      </label>
                    </ActionForm>
                  </details>
                </div>
              </section>
            );
          })}

          <details className="panel tint" style={{ marginTop: 32 }}>
            <summary>Add a property</summary>
            <ActionForm action={addProperty} submit="Add property">
              <input type="hidden" name="clientId" value={client.id} />
              <label>
                Address
                <input name="address" placeholder="123 Main St, Springfield" required />
              </label>
              <label>
                What the work involves <span className="hint">The crew sees this</span>
                <textarea name="description" rows={3} />
              </label>
            </ActionForm>
            {!mapsOn && (
              <p className="hint" style={{ marginTop: 8 }}>
                Address checking is off until a Google Maps key is added. Addresses are saved as typed.
              </p>
            )}
          </details>
        </div>

        <aside className="rail">
          {problems.length > 0 && (
            <section className="ruled" id="problems">
              <h2 className="label">Problems reported</h2>
              <ul className="rail-list attention-list">
                {problems.map((r) => (
                  <li key={r.id} className={r.resolvedAt ? "resolved" : "problem"}>
                    <div className="row between">
                      <span className="hint">
                        {dateOf(r.createdAt)} &middot; {r.resolvedAt ? "taken care of" : "open"}
                      </span>
                      <form action={resolveProblem} className="plain">
                        <input type="hidden" name="reportId" value={r.id} />
                        {r.resolvedAt && <input type="hidden" name="reopen" value="1" />}
                        <button className="link">{r.resolvedAt ? "Reopen" : "Mark taken care of"}</button>
                      </form>
                    </div>
                    <div>{r.body}</div>
                    <PhotoStrip ids={problemPics.filter((x) => x.problemReportId === r.id).map((x) => x.id)} label="Problem report" />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="ruled">
            <div className="row between">
              <h2 className="label" style={{ margin: 0 }}>Invoices</h2>
              <form action={newInvoice} className="plain">
                <input type="hidden" name="clientId" value={client.id} />
                <button className="link">New invoice</button>
              </form>
            </div>
            {owed > 0 && (
              <p style={{ margin: "8px 0" }}>
                Owes <b className="num">{formatCents(owed)}</b>
              </p>
            )}
            {clientInvoices.length === 0 ? (
              <p className="muted">No invoices yet.</p>
            ) : (
              <table style={{ marginBottom: 12 }}>
                <tbody>
                  {clientInvoices.map((inv) => (
                    <tr key={inv.id}>
                      <td>
                        <Link href={`/owner/invoices/${inv.id}`}>{inv.number}</Link>
                      </td>
                      <td className="nowrap">
                        {inv.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </td>
                      <td>
                        <span className={`state ${inv.status === "sent" ? "opened" : inv.status === "draft" ? "not_sent" : inv.status}`}>
                          {STATUS_LABELS[inv.status]}
                        </span>
                      </td>
                      <td className="money">{formatCents(inv.totalCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="ruled">
            <h2 className="label">Client login</h2>
            <ActionForm action={clientLogin} submit={login ? "Give a new PIN" : "Create login"} keep secondary>
              <input type="hidden" name="clientId" value={client.id} />
              <p>
                {login ? (
                  <>
                    ID <b className="mono">{login.loginId}</b>. The client uses this to see how far away the crew is and
                    pay invoices.
                  </>
                ) : (
                  "No login yet. With one, the client can see how far away the crew is and pay invoices."
                )}
              </p>
            </ActionForm>
          </section>

          <section className="ruled" id="billing">
            <h2 className="label">Billing</h2>
            {plans.length > 0 && (
              <ul className="rail-list">
                {plans.map((p) => (
                  <li key={p.id}>
                    <div className="row between">
                      <b>{p.name}</b>
                      <span className="num">{formatCents(p.amountCents)}</span>
                    </div>
                    <div className="hint">
                      Billed {EVERY[p.everyMonths] ?? `every ${p.everyMonths} months`}, next on {dayLabel(p.nextBillOn)}
                      {p.endsOn && `, ends ${dayLabel(p.endsOn)}`}
                    </div>
                    <form action={stopPlan} className="plain">
                      <input type="hidden" name="planId" value={p.id} />
                      <button className="link danger">Stop this plan</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <details className="panel">
              <summary>Add a service plan</summary>
              <p className="hint">A set amount billed on a schedule, like a monthly mowing contract or a season of plowing.</p>
              <ActionForm action={addPlan} submit="Add plan">
                <input type="hidden" name="clientId" value={client.id} />
                <label>
                  Name
                  <input name="name" placeholder="Winter plowing" required />
                </label>
                <div className="fields">
                  <label className="short">
                    Amount
                    <input name="amount" inputMode="decimal" required />
                  </label>
                  <label>
                    How often
                    <select name="everyMonths" defaultValue="1">
                      <option value="1">Monthly</option>
                      <option value="2">Every 2 months</option>
                      <option value="3">Every 3 months</option>
                      <option value="6">Twice a year</option>
                      <option value="12">Yearly</option>
                    </select>
                  </label>
                </div>
                <div className="fields">
                  <label>
                    First bill
                    <input type="date" name="nextBillOn" defaultValue={today} required />
                  </label>
                  <label>
                    Last bill <span className="hint">Optional</span>
                    <input type="date" name="endsOn" />
                  </label>
                </div>
                <label className="check" style={{ marginBottom: 16 }}>
                  <input type="checkbox" name="taxable" defaultChecked /> Taxable
                </label>
              </ActionForm>
            </details>
            <details className="panel">
              <summary>Payment terms and note</summary>
              <ActionForm action={setClientBilling} submit="Save" keep>
                <input type="hidden" name="clientId" value={client.id} />
                <label style={{ maxWidth: 220 }}>
                  Days to pay
                  <input
                    name="termsDays"
                    inputMode="numeric"
                    defaultValue={client.termsDays ?? ""}
                    placeholder={`Usual: ${biz?.paymentTermsDays ?? 15}`}
                  />
                </label>
                <label>
                  Note on every invoice
                  <textarea name="invoiceNote" rows={2} defaultValue={client.invoiceNote ?? ""} placeholder="PO 4471" />
                </label>
              </ActionForm>
            </details>
            <div className="hint" style={{ marginTop: 16 }}>
              {client.savedCardLabel ? (
                <>
                  Card on file: {client.savedCardLabel}.{" "}
                  <form action={forgetCard} className="plain inline">
                    <input type="hidden" name="clientId" value={client.id} />
                    <button className="link">Forget it</button>
                  </form>
                </>
              ) : biz?.saveCards ? (
                "No card on file. One is saved the next time they pay by card online."
              ) : null}
            </div>
          </section>

          <section className="ruled">
            <div className="row between">
              <h2 className="label">Estimates</h2>
              <form action={newEstimate} className="plain">
                <input type="hidden" name="clientId" value={client.id} />
                <button className="link">New estimate</button>
              </form>
            </div>
            {ests.length === 0 ? (
              <p className="hint">None yet.</p>
            ) : (
              <ul className="rail-list">
                {ests.map((e) => (
                  <li key={e.id} className="row between">
                    <Link href={`/owner/estimates/${e.id}`}>Estimate {e.number}</Link>
                    <span className="hint">{ESTIMATE_LABELS[e.status]}</span>
                    <span className="num">{formatCents(e.totalCents)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ruled">
            <details>
              <summary>Contact details</summary>
              <ActionForm action={updateClient} submit="Save" keep>
                <input type="hidden" name="clientId" value={client.id} />
                <ClientFields c={client} />
              </ActionForm>
            </details>
            {client.notes && <p className="muted" style={{ whiteSpace: "pre-wrap" }}>{client.notes}</p>}
          </section>
        </aside>
      </div>
    </>
  );
}
