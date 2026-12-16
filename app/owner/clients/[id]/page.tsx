import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { clients, invoices, jobs, properties, users } from "@/db/schema";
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
import ActionForm from "@/components/ActionForm";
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
        </div>
        <div className="row tight muted">
          {client.phone && <a href={`tel:${client.phone.replace(/[^0-9+]/g, "")}`}>{client.phone}</a>}
          {client.email && <a href={`mailto:${client.email}`}>{client.email}</a>}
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
                            {j.estimatedMinutes ? <span className="hint"> &middot; about {j.estimatedMinutes} min</span> : null}
                          </span>
                          <span>{FREQUENCY_LABELS[j.frequency]}</span>
                          <span className="money right">
                            {formatCents(j.priceCents)}
                            {!j.taxable && <span className="hint"> no tax</span>}
                          </span>
                          <span className="edit">Edit</span>
                        </summary>
                        <ActionForm action={updateJob} submit="Save" keep className="svc-form">
                          <input type="hidden" name="jobId" value={j.id} />
                          <JobFields j={j} editing />
                        </ActionForm>
                      </details>
                    ))}
                  </div>
                )}

                <div className="row" style={{ gap: "0 24px" }}>
                  <details>
                    <summary>Add a service</summary>
                    <ActionForm action={addJob} submit="Add service">
                      <input type="hidden" name="propertyId" value={p.id} />
                      <JobFields />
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
