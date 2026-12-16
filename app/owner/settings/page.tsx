import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, taxRates } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { formatPercent } from "@/lib/invoice-math";
import {
  addTaxRate,
  changeTaxRate,
  updateBusiness,
  updateInvoiceSettings,
  updateLogo,
} from "@/app/actions/settings";
import ActionForm from "@/components/ActionForm";

export default async function Settings() {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  if (!biz) return null;
  const rates = await db
    .select()
    .from(taxRates)
    .where(eq(taxRates.businessId, owner.businessId))
    .orderBy(asc(taxRates.name));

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
      </div>
    </>
  );
}
