import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, syncLog, taxRates } from "@/db/schema";
import { qboConfigured } from "@/lib/quickbooks";
import { stripe } from "@/lib/stripe";
import { shortDateIn } from "@/lib/dates";
import { centsToInput } from "@/lib/money";
import { requireRole } from "@/lib/auth";
import { formatPercent } from "@/lib/invoice-math";
import {
  addReader,
  addTaxRate,
  changeTaxRate,
  disconnectQuickBooks,
  removeReader,
  syncQuickBooksNow,
  updateBusiness,
  updateInvoiceSettings,
  updateLogo,
  updatePaymentSettings,
} from "@/app/actions/settings";
import ActionForm from "@/components/ActionForm";

const QBO_MESSAGES: Record<string, string> = {
  connected: "QuickBooks is connected. New invoices and payments go over on their own.",
  failed: "QuickBooks didn't finish connecting. Try again.",
  "not-set-up": "QuickBooks isn't set up for Routey yet.",
};

export default async function Settings({ searchParams }: { searchParams: Promise<{ qbo?: string }> }) {
  const owner = await requireRole("owner");
  const qbo = (await searchParams).qbo;
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  if (!biz) return null;
  const rates = await db
    .select()
    .from(taxRates)
    .where(eq(taxRates.businessId, owner.businessId))
    .orderBy(asc(taxRates.name));
  const log = await db
    .select()
    .from(syncLog)
    .where(eq(syncLog.businessId, owner.businessId))
    .orderBy(desc(syncLog.createdAt))
    .limit(8);
  const hasStripe = !!stripe();
  const pct = (milli: number) => (milli ? formatPercent(milli) : "");

  return (
    <>
      <div className="page-head">
        <h1>Settings</h1>
      </div>
      <div className="sheet">
        <section>
          <div>
            <h2>Business</h2>
            <p className="about">Shown on invoices and pay pages. Routes start and end at the yard address.</p>
          </div>
          <ActionForm action={updateBusiness} submit="Save" keep>
            <label>
              Business name
              <input name="name" defaultValue={biz.name} required />
            </label>
            <label>
              Mailing address
              <input name="address" defaultValue={biz.address ?? ""} />
            </label>
            <div className="fields">
              <label>
                Phone
                <input name="phone" type="tel" defaultValue={biz.phone ?? ""} />
              </label>
              <label>
                Email
                <input name="email" type="email" defaultValue={biz.email ?? ""} />
              </label>
            </div>
            <label>
              Where routes start and end <span className="hint">Usually the shop or yard</span>
              <input name="homeAddress" defaultValue={biz.homeAddress ?? ""} />
            </label>
          </ActionForm>
        </section>

        <section>
          <div>
            <h2>Logo</h2>
            <p className="about">PNG, JPG or WebP under 300 KB. It goes at the top of every invoice.</p>
          </div>
          <ActionForm action={updateLogo} submit="Save logo" keep>
            {biz.logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={biz.logoUrl} alt="Current logo" style={{ maxHeight: 80, maxWidth: 240, display: "block", marginBottom: 12 }} />
            )}
            <label>
              Image
              <input type="file" name="logo" accept="image/png,image/jpeg,image/webp" />
            </label>
            {biz.logoUrl && (
              <label className="check">
                <input type="checkbox" name="remove" /> Remove the logo
              </label>
            )}
          </ActionForm>
        </section>

        <section>
          <div>
            <h2>Sales tax</h2>
            <p className="about">
              The default goes on new invoices. You can pick a different rate on any unsent invoice, and mark each
              service taxable or not.
            </p>
          </div>
          <div>
            {rates.length > 0 && (
              <table style={{ marginBottom: 24 }}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th className="num">Rate</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rates.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <b>{r.name}</b>
                        {r.isDefault && <span className="hint"> default</span>}
                      </td>
                      <td className="num">{formatPercent(r.rateMilli)}</td>
                      <td className="right">
                        <div className="row tight" style={{ justifyContent: "flex-end", gap: "4px 16px" }}>
                          {!r.isDefault && (
                            <form action={changeTaxRate} className="plain">
                              <input type="hidden" name="rateId" value={r.id} />
                              <input type="hidden" name="change" value="default" />
                              <button className="link">Make default</button>
                            </form>
                          )}
                          <form action={changeTaxRate} className="plain">
                            <input type="hidden" name="rateId" value={r.id} />
                            <input type="hidden" name="change" value="delete" />
                            <button className="link danger" aria-label={`Delete ${r.name}`}>
                              Delete
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <ActionForm action={addTaxRate} submit="Add rate" secondary>
              <div className="fields">
                <label>
                  Name
                  <input name="name" placeholder="Saratoga County" required />
                </label>
                <label className="short">
                  Rate %
                  <input name="rate" inputMode="decimal" placeholder="8.875" required />
                </label>
              </div>
            </ActionForm>
          </div>
        </section>

        <section>
          <div>
            <h2>Invoices</h2>
            <p className="about">
              When holding is off, an invoice goes out as soon as the crew marks the stop Done. Invoices with extra
              work always wait for you to price them.
            </p>
          </div>
          <ActionForm action={updateInvoiceSettings} submit="Save" keep>
            <label style={{ maxWidth: 220 }}>
              Days to pay <span className="hint">After it goes out</span>
              <input name="paymentTermsDays" inputMode="numeric" defaultValue={biz.paymentTermsDays} required />
            </label>
            <label className="check" style={{ marginBottom: 16 }}>
              <input type="checkbox" name="holdInvoices" defaultChecked={biz.holdInvoices} />
              Hold every invoice for me to look over before it goes out
            </label>
          </ActionForm>
        </section>
        <section id="payments">
          <div>
            <h2>Payments</h2>
            <p className="about">
              How clients can pay online and what happens when they&apos;re late. Reminders and late fees run once a day.
            </p>
            {!hasStripe && <p className="attention">Online payments are off until Stripe is set up.</p>}
          </div>
          <ActionForm action={updatePaymentSettings} submit="Save" keep>
            <label className="check">
              <input type="checkbox" name="allowBankPayments" defaultChecked={biz.allowBankPayments} />
              Let clients pay from a bank account (lower fees, takes a few days to clear)
            </label>
            <label className="check" style={{ marginBottom: 16 }}>
              <input type="checkbox" name="saveCards" defaultChecked={biz.saveCards} />
              Save a client&apos;s card when they pay, so you can charge it next time
            </label>
            <label style={{ maxWidth: 360 }}>
              Card fee passed to the client <span className="hint">Percent</span>
              <input name="convenienceFee" style={{ maxWidth: 220 }} inputMode="decimal" defaultValue={pct(biz.convenienceFeeMilli)} placeholder="None" />
            </label>
            <p className="hint">Check your state&apos;s rules before adding a card fee. Bank payments never get one.</p>
            <fieldset className="plainset">
              <legend>Late fee</legend>
              <div className="fields">
                <label className="short">
                  Flat
                  <input
                    name="lateFeeFlat"
                    inputMode="decimal"
                    defaultValue={biz.lateFeeCents ? centsToInput(biz.lateFeeCents) : ""}
                    placeholder="$0"
                  />
                </label>
                <label className="short">
                  Or percent
                  <input name="lateFeePercent" inputMode="decimal" defaultValue={pct(biz.lateFeeMilli)} placeholder="0%" />
                </label>
                <label className="short">
                  Days late
                  <input name="lateFeeAfterDays" inputMode="numeric" defaultValue={biz.lateFeeAfterDays || ""} placeholder="10" />
                </label>
              </div>
              <p className="hint">Added once to an unpaid invoice that many days after it was due. Leave both amounts blank for no late fee.</p>
            </fieldset>
            <label style={{ maxWidth: 360 }}>
              Remind overdue clients every <span className="hint">Days</span>
              <input name="reminderEveryDays" style={{ maxWidth: 220 }} inputMode="numeric" defaultValue={biz.reminderEveryDays || ""} placeholder="Never" />
            </label>
          </ActionForm>
        </section>

        <section id="reader">
          <div>
            <h2>Card reader</h2>
            <p className="about">
              A Stripe reader (WisePOS E or S700) on Wi-Fi lets you take a tap or chip card in person from any
              invoice.
            </p>
          </div>
          {!hasStripe ? (
            <p className="muted">Available once Stripe is set up.</p>
          ) : biz.terminalReaderId ? (
            <div>
              <p>
                <b>{biz.terminalReaderLabel ?? "Card reader"}</b> is ready.
              </p>
              <form action={removeReader}>
                <button className="link danger">Remove reader</button>
              </form>
            </div>
          ) : (
            <ActionForm action={addReader} submit="Add reader">
              <label style={{ maxWidth: 260 }}>
                Code on the reader&apos;s screen
                <input name="code" autoComplete="off" required />
              </label>
              <p className="hint">On the reader, open Settings, then Generate pairing code.</p>
              <label style={{ maxWidth: 260 }}>
                Name <span className="hint">Optional</span>
                <input name="label" placeholder="Truck 2 reader" />
              </label>
            </ActionForm>
          )}
        </section>

        <section id="quickbooks">
          <div>
            <h2>QuickBooks</h2>
            <p className="about">
              Sends each invoice and payment to QuickBooks Online, so you aren&apos;t typing them in twice. Clients are
              matched by name.
            </p>
          </div>
          <div>
            {qbo && QBO_MESSAGES[qbo] && (
              <p className={qbo === "connected" ? "notice" : "error"} role="status">
                {QBO_MESSAGES[qbo]}
              </p>
            )}
            {!qboConfigured() ? (
              <p className="muted">Not set up for Routey yet. It needs a QuickBooks developer app.</p>
            ) : biz.qboRealmId ? (
              <>
                <p>Connected.</p>
                <div className="row tight">
                  <ActionForm action={syncQuickBooksNow} submit="Send anything missing now" keep secondary>
                    <span />
                  </ActionForm>
                  <form action={disconnectQuickBooks}>
                    <button className="link danger">Disconnect</button>
                  </form>
                </div>
              </>
            ) : (
              <a className="button" href="/api/quickbooks/connect">
                Connect QuickBooks
              </a>
            )}
            {log.length > 0 && (
              <details style={{ marginTop: 16 }}>
                <summary>Recent sync activity</summary>
                <ul className="rail-list">
                  {log.map((l) => (
                    <li key={l.id} className={l.ok ? "" : "error"}>
                      <span className="hint">{shortDateIn(biz.timezone, l.createdAt)}</span> {l.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
