import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { payments, taxRates } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { invoiceWithLines, payLink } from "@/lib/invoicing";
import { formatPercent } from "@/lib/invoice-math";
import { daysOverdue, invoiceState } from "@/lib/invoice-status";
import { shortDateIn } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { stripe } from "@/lib/stripe";
import {
  addLine,
  chargeCard,
  chargeOnReader,
  checkReader,
  emailAgain,
  remind,
  setInvoiceNote,
  markPaid,
  removeLine,
  send,
  setInvoiceTax,
  textAgain,
  updateLine,
  voidInvoice,
} from "@/app/actions/invoices";
import ActionForm from "@/components/ActionForm";
import InvoiceView from "@/components/InvoiceView";
import LineFields from "@/components/LineFields";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const owner = await requireRole("owner");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const data = await invoiceWithLines(owner.businessId, id);
  if (!data || !data.business) notFound();
  const { invoice, lines } = data;
  const now = new Date();
  const state = invoiceState(invoice, now);
  const day = (d: Date) => shortDateIn(data.business?.timezone ?? "America/New_York", d);
  const rates = await db
    .select()
    .from(taxRates)
    .where(eq(taxRates.businessId, owner.businessId))
    .orderBy(asc(taxRates.name));
  const paid = await db.select().from(payments).where(eq(payments.invoiceId, invoice.id));
  const draft = invoice.status === "draft";
  const needsPrice = lines.some((l) => l.unitCents === 0);
  const hasStripe = !!stripe();

  return (
    <>
      <Link className="back" href="/owner/invoices">
        ← Invoices
      </Link>
      <div className="page-head">
        <div>
          {data.client && (
            <Link className="eyebrow" href={`/owner/clients/${data.client.id}`}>
              {data.client.name}
            </Link>
          )}
          <h1>Invoice {invoice.number}</h1>
        </div>
      </div>

      <div className="split">
        <div>
          {draft && needsPrice && (
            <p className="attention">The crew noted extra work. Price it below, then send the invoice.</p>
          )}

          {invoice.kind === "deposit" && invoice.estimateId && (
            <p className="hint">
              Deposit for <Link href={`/owner/estimates/${invoice.estimateId}`}>an accepted estimate</Link>.
            </p>
          )}
          <InvoiceView {...data} business={data.business} note={invoice.note} />

          {draft && (
            <section className="ruled no-print">
              <h2>Edit lines</h2>
              {lines.map((l) => (
                <details key={l.id} className="panel">
                  <summary>
                    {l.description}:{" "}
                    {l.unitCents === 0 ? <span className="error">needs a price</span> : formatCents(l.unitCents * l.quantity)}
                  </summary>
                  <ActionForm action={updateLine} submit="Save line" keep>
                    <input type="hidden" name="invoiceId" value={invoice.id} />
                    <input type="hidden" name="lineId" value={l.id} />
                    <LineFields l={l} />
                  </ActionForm>
                  <form action={removeLine} style={{ marginTop: 8 }}>
                    <input type="hidden" name="invoiceId" value={invoice.id} />
                    <input type="hidden" name="lineId" value={l.id} />
                    <button className="link danger">Remove line</button>
                  </form>
                </details>
              ))}
              <details className="panel" open={lines.length === 0}>
                <summary>Add a line</summary>
                <ActionForm action={addLine} submit="Add line">
                  <input type="hidden" name="invoiceId" value={invoice.id} />
                  <LineFields />
                </ActionForm>
              </details>
            </section>
          )}
        </div>

        <aside className="rail no-print">
          {draft && (
            <section style={{ marginBottom: 32 }}>
              <form action={setInvoiceTax} className="row tight" style={{ alignItems: "flex-end", marginBottom: 16 }}>
                <input type="hidden" name="invoiceId" value={invoice.id} />
                <label style={{ flex: 1, margin: 0 }}>
                  Sales tax
                  <select
                    name="taxRateId"
                    defaultValue={String(rates.find((r) => r.rateMilli === invoice.taxRateMilli)?.id ?? "none")}
                  >
                    <option value="none">No tax</option>
                    {rates.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({formatPercent(r.rateMilli)})
                      </option>
                    ))}
                  </select>
                </label>
                <button className="secondary">Apply</button>
              </form>
              {rates.length === 0 && (
                <p className="hint">
                  Add your sales tax rates on the <Link href="/owner/settings">Settings</Link> page.
                </p>
              )}
              <ActionForm action={setInvoiceNote} submit="Save note" keep secondary className="tight-form">
                <input type="hidden" name="invoiceId" value={invoice.id} />
                <label>
                  Note on the invoice
                  <textarea name="note" rows={2} defaultValue={invoice.note ?? ""} placeholder="Thanks for your business!" />
                </label>
              </ActionForm>
              <ActionForm action={send} submit={`Send ${formatCents(invoice.totalCents)} invoice`} keep buttonClass="big">
                <input type="hidden" name="invoiceId" value={invoice.id} />
              </ActionForm>
            </section>
          )}

          {invoice.status === "sent" && invoice.payToken && (
            <section className="ruled">
              <h2 className="label">Delivery</h2>
              <ul className="rail-list">
                <li>
                  {invoice.emailedAt
                    ? `Emailed to ${data.client?.email} on ${day(invoice.emailedAt)}.`
                    : data.client?.email
                      ? "Not emailed yet."
                      : "This client has no email. Share the pay link another way, or add their email and send it."}
                </li>
                {data.client?.textInvoices && (
                  <li>{invoice.textedAt ? `Texted to ${data.client.phone} on ${day(invoice.textedAt)}.` : "Not texted yet."}</li>
                )}
                <li>
                  {invoice.firstViewedAt
                    ? `Opened ${day(invoice.firstViewedAt)}` +
                      (invoice.viewCount > 1 ? `, ${invoice.viewCount} times, last on ${day(invoice.lastViewedAt!)}.` : ".")
                    : "Not opened yet."}
                </li>
                {invoice.dueAt && (
                  <li>
                    {state === "overdue" ? (
                      <span className="state overdue">
                        Overdue by {daysOverdue(invoice.dueAt, now)} day{daysOverdue(invoice.dueAt, now) === 1 ? "" : "s"}
                      </span>
                    ) : (
                      `Due ${day(invoice.dueAt)}.`
                    )}
                  </li>
                )}
              </ul>
              <label>
                Pay link
                <input readOnly value={payLink(invoice.payToken)} className="mono" style={{ fontSize: "var(--fs-0)" }} />
              </label>
              {!data.business?.terminalReaderId && (
                <p className="hint">To take a card in person, open the pay link on your phone and type the card in.</p>
              )}
              <div className="row tight">
                {data.client?.email && (
                  <ActionForm action={emailAgain} submit={invoice.emailedAt ? "Email again" : "Email it"} keep secondary>
                    <input type="hidden" name="invoiceId" value={invoice.id} />
                  </ActionForm>
                )}
                {data.client?.textInvoices && data.client.phone && (
                  <ActionForm action={textAgain} submit={invoice.textedAt ? "Text again" : "Text it"} keep secondary>
                    <input type="hidden" name="invoiceId" value={invoice.id} />
                  </ActionForm>
                )}
              </div>
            </section>
          )}

          {invoice.status === "sent" && (
            <section className="ruled">
              <h2 className="label">Collect</h2>
              {invoice.reminderCount > 0 && invoice.lastReminderAt && (
                <p className="hint">
                  {invoice.reminderCount} reminder{invoice.reminderCount === 1 ? "" : "s"} sent, last on {day(invoice.lastReminderAt)}.
                </p>
              )}
              {invoice.lateFeeAppliedAt && <p className="hint">Late fee added {day(invoice.lateFeeAppliedAt)}.</p>}
              {data.client?.email && (
                <ActionForm action={remind} submit="Send a reminder" keep secondary>
                  <input type="hidden" name="invoiceId" value={invoice.id} />
                </ActionForm>
              )}
              {hasStripe && data.client?.savedCardLabel && (
                <div style={{ marginTop: 16 }}>
                  <ActionForm action={chargeCard} submit={`Charge ${data.client.savedCardLabel}`} keep>
                    <input type="hidden" name="invoiceId" value={invoice.id} />
                  </ActionForm>
                  <p className="hint">The client saved this card when they paid before.</p>
                </div>
              )}
              {hasStripe && data.business?.terminalReaderId && (
                <div style={{ marginTop: 16 }}>
                  <div className="row tight">
                    <ActionForm action={chargeOnReader} submit="Charge on card reader" keep>
                      <input type="hidden" name="invoiceId" value={invoice.id} />
                    </ActionForm>
                    {invoice.stripePaymentIntentId && (
                      <ActionForm action={checkReader} submit="Check payment" keep secondary>
                        <input type="hidden" name="invoiceId" value={invoice.id} />
                      </ActionForm>
                    )}
                  </div>
                  <p className="hint">Sends {formatCents(invoice.totalCents)} to {data.business.terminalReaderLabel ?? "your reader"}.</p>
                </div>
              )}
            </section>
          )}

          {(invoice.status === "draft" || invoice.status === "sent") && (
            <section className="ruled">
              <h2 className="label">Got paid another way?</h2>
              <ActionForm action={markPaid} submit="Mark paid" keep secondary>
                <input type="hidden" name="invoiceId" value={invoice.id} />
                <label>
                  How
                  <select name="method">
                    <option value="cash">Cash</option>
                    <option value="check">Check</option>
                    <option value="card">Card, outside Routey</option>
                    <option value="other">Other</option>
                  </select>
                </label>
              </ActionForm>
              <form action={voidInvoice} style={{ marginTop: 16 }}>
                <input type="hidden" name="invoiceId" value={invoice.id} />
                <button className="link danger">Void this invoice</button>
              </form>
            </section>
          )}

          {paid.length > 0 && (
            <section className="ruled">
              <h2 className="label">Payments</h2>
              <ul className="rail-list">
                {paid.map((p) => (
                  <li key={p.id} className="row between">
                    <span>
                      {p.method} &middot;{" "}
                      {p.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                    </span>
                    <b className="num">{formatCents(p.amountCents)}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
