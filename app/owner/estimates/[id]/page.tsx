import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { invoices, photos, properties, taxRates } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { shortDateIn } from "@/lib/dates";
import { ESTIMATE_LABELS, estimateLink, estimateWithLines } from "@/lib/estimates";
import { formatPercent } from "@/lib/invoice-math";
import { centsToInput, formatCents } from "@/lib/money";
import {
  addEstimateLine,
  addEstimatePhotos,
  convertEstimate,
  deleteEstimate,
  removeEstimateLine,
  sendEstimateAction,
  updateEstimateLine,
  updateEstimateTerms,
} from "@/app/actions/estimates";
import { removePhoto } from "@/app/actions/field";
import ActionForm from "@/components/ActionForm";
import InvoiceView from "@/components/InvoiceView";
import LineFields from "@/components/LineFields";
import PhotoPicker from "@/components/PhotoPicker";
import PrintButton from "@/components/PrintButton";

export default async function EstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const owner = await requireRole("owner");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const data = await estimateWithLines(id);
  if (!data || data.estimate.businessId !== owner.businessId) notFound();
  const { estimate, lines, client, business } = data;
  const day = (d: Date) => shortDateIn(business.timezone, d);
  const open = estimate.status === "draft" || estimate.status === "sent";
  const rates = await db
    .select()
    .from(taxRates)
    .where(eq(taxRates.businessId, owner.businessId))
    .orderBy(asc(taxRates.name));
  const pics = await db
    .select({ id: photos.id })
    .from(photos)
    .where(and(eq(photos.estimateId, estimate.id), eq(photos.businessId, owner.businessId)))
    .orderBy(asc(photos.id));
  const prop = estimate.propertyId
    ? await db.query.properties.findFirst({ where: eq(properties.id, estimate.propertyId) })
    : null;
  const deposit = estimate.depositInvoiceId
    ? await db.query.invoices.findFirst({ where: eq(invoices.id, estimate.depositInvoiceId) })
    : null;

  return (
    <>
      <Link className="back no-print" href="/owner/estimates">
        ← Estimates
      </Link>
      <div className="page-head no-print">
        <div>
          {client && (
            <Link className="eyebrow" href={`/owner/clients/${client.id}`}>
              {client.name}
            </Link>
          )}
          <h1>Estimate {estimate.number}</h1>
        </div>
        <PrintButton />
      </div>

      <div className="split">
        <div>
          <InvoiceView
            invoice={{ ...estimate, paidAt: null }}
            lines={lines}
            business={business}
            client={client}
            serviceAddress={prop?.address ?? null}
            serviceDate={null}
            docTitle="Estimate"
            toLabel="Prepared for"
            statusText={ESTIMATE_LABELS[estimate.status]}
            statusClass={
              estimate.status === "sent"
                ? "opened"
                : estimate.status === "declined"
                  ? "overdue"
                  : estimate.status === "draft"
                    ? "not_sent"
                    : "paid"
            }
            note={estimate.note}
            depositCents={estimate.depositCents}
            photoIds={pics.map((p) => p.id)}
          />

          {open && (
            <section className="ruled no-print">
              <h2>Edit lines</h2>
              {estimate.status === "sent" && (
                <p className="hint">The client already has the link. Changes show up there right away.</p>
              )}
              {lines.map((l) => (
                <details key={l.id} className="panel">
                  <summary>
                    {l.description}: {formatCents(l.unitCents * l.quantity)}
                  </summary>
                  <ActionForm action={updateEstimateLine} submit="Save line" keep>
                    <input type="hidden" name="estimateId" value={estimate.id} />
                    <input type="hidden" name="lineId" value={l.id} />
                    <LineFields l={l} />
                  </ActionForm>
                  <form action={removeEstimateLine} style={{ marginTop: 8 }}>
                    <input type="hidden" name="estimateId" value={estimate.id} />
                    <input type="hidden" name="lineId" value={l.id} />
                    <button className="link danger">Remove line</button>
                  </form>
                </details>
              ))}
              <div className="panel" id="add-line">
                <h3 className="label">Add a line</h3>
                <ActionForm action={addEstimateLine} submit="Add line">
                  <input type="hidden" name="estimateId" value={estimate.id} />
                  <LineFields />
                </ActionForm>
              </div>
            </section>
          )}

          <section className="ruled no-print">
            <h2>Photos</h2>
            <p className="hint">The client sees these on the estimate. Good for showing the problem spot or the plan.</p>
            <ActionForm action={addEstimatePhotos} submit="Add photos">
              <input type="hidden" name="estimateId" value={estimate.id} />
              <PhotoPicker label="Photos" hint="Up to 4 at a time" />
            </ActionForm>
            {pics.length > 0 && (
              <ul className="rail-list" style={{ marginTop: 16 }}>
                {pics.map((p, i) => (
                  <li key={p.id} className="row between">
                    <span>Photo {i + 1}</span>
                    <form action={removePhoto}>
                      <input type="hidden" name="photoId" value={p.id} />
                      <button className="link danger">Remove</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="rail no-print">
          {open && (
            <section style={{ marginBottom: 32 }}>
              <ActionForm action={updateEstimateTerms} submit="Save terms" keep secondary>
                <input type="hidden" name="estimateId" value={estimate.id} />
                <label>
                  Sales tax
                  <select
                    name="taxRateId"
                    defaultValue={String(rates.find((r) => r.rateMilli === estimate.taxRateMilli)?.id ?? "none")}
                  >
                    <option value="none">No tax</option>
                    {rates.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({formatPercent(r.rateMilli)})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Deposit to start
                  <input
                    name="deposit"
                    inputMode="decimal"
                    placeholder="None"
                    defaultValue={estimate.depositCents ? centsToInput(estimate.depositCents) : ""}
                    aria-describedby="deposit-hint"
                  />
                </label>
                <p className="hint" id="deposit-hint">
                  Dollars (150) or a percent of the total (25%). The client pays it when they accept.
                </p>
                <label>
                  Note to the client
                  <textarea name="note" rows={3} defaultValue={estimate.note ?? ""} />
                </label>
              </ActionForm>
            </section>
          )}

          {open && (
            <section className="ruled">
              <h2 className="label">{estimate.status === "draft" ? "Send it" : "Sent"}</h2>
              {estimate.sentAt && <p>Sent {day(estimate.sentAt)}.</p>}
              <ActionForm
                action={sendEstimateAction}
                submit={estimate.status === "draft" ? `Send ${formatCents(estimate.totalCents)} estimate` : "Email it again"}
                keep
                buttonClass={estimate.status === "draft" ? "big" : "secondary"}
              >
                <input type="hidden" name="estimateId" value={estimate.id} />
              </ActionForm>
              {!client?.email && <p className="hint">This client has no email. Copy the link below and text it to them.</p>}
              {estimate.publicToken && (
                <label style={{ marginTop: 16 }}>
                  Client&apos;s link
                  <input readOnly value={estimateLink(estimate.publicToken)} className="mono" style={{ fontSize: "var(--fs-0)" }} />
                </label>
              )}
            </section>
          )}

          {estimate.status === "accepted" && (
            <section className="ruled">
              <h2 className="label">Accepted {estimate.acceptedAt && day(estimate.acceptedAt)}</h2>
              {deposit && (
                <p>
                  Deposit{" "}
                  <Link href={`/owner/invoices/${deposit.id}`}>invoice {deposit.number}</Link>:{" "}
                  {deposit.status === "paid" ? <span className="state paid">Paid</span> : <span className="state opened">Not paid yet</span>}
                </p>
              )}
              <p className="hint">When the work is done, turn this into an invoice. A paid deposit comes off the total.</p>
              <form action={convertEstimate}>
                <input type="hidden" name="estimateId" value={estimate.id} />
                <button className="big">Make the invoice</button>
              </form>
            </section>
          )}

          {estimate.status === "sent" && (
            <section className="ruled">
              <h2 className="label">Client said yes another way?</h2>
              <form action={convertEstimate}>
                <input type="hidden" name="estimateId" value={estimate.id} />
                <button className="secondary">Make the invoice now</button>
              </form>
            </section>
          )}

          {estimate.status === "converted" && estimate.invoiceId && (
            <section className="ruled">
              <h2 className="label">Invoiced</h2>
              <p>
                <Link href={`/owner/invoices/${estimate.invoiceId}`}>Open the invoice</Link>
              </p>
            </section>
          )}

          {estimate.status === "declined" && (
            <section className="ruled">
              <h2 className="label">Declined {estimate.declinedAt && day(estimate.declinedAt)}</h2>
            </section>
          )}

          {estimate.status === "draft" && (
            <form action={deleteEstimate} style={{ marginTop: 24 }}>
              <input type="hidden" name="estimateId" value={estimate.id} />
              <button className="link danger">Delete this draft</button>
            </form>
          )}
        </aside>
      </div>
    </>
  );
}
