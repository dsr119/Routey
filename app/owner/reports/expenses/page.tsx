import Link from "next/link";
import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, photos, receipts, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/receipts";
import { addOwnerReceipt, deleteReceipt } from "@/app/actions/field";
import ActionForm from "@/components/ActionForm";
import ReceiptFields from "@/components/ReceiptFields";

function shiftMonth(month: string, n: number): string {
  const d = new Date(`${month}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

export default async function Expenses({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const today = todayIn(biz?.timezone ?? "America/New_York");
  const asked = (await searchParams).month;
  const month = asked && /^\d{4}-\d{2}$/.test(asked) ? asked : today.slice(0, 7);
  const next = shiftMonth(month, 1);

  const rows = await db
    .select({
      id: receipts.id,
      amountCents: receipts.amountCents,
      category: receipts.category,
      note: receipts.note,
      spentOn: receipts.spentOn,
      who: users.name,
      client: clients.name,
    })
    .from(receipts)
    .innerJoin(users, eq(receipts.userId, users.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .where(and(eq(receipts.businessId, owner.businessId), gte(receipts.spentOn, `${month}-01`), lt(receipts.spentOn, `${next}-01`)))
    .orderBy(desc(receipts.spentOn), desc(receipts.id));
  const pics = rows.length
    ? await db
        .select({ id: photos.id, receiptId: photos.receiptId })
        .from(photos)
        .where(inArray(photos.receiptId, rows.map((r) => r.id)))
    : [];
  const total = rows.reduce((t, r) => t + r.amountCents, 0);
  const clientList = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(and(eq(clients.businessId, owner.businessId), eq(clients.active, true)))
    .orderBy(asc(clients.name));
  const label = new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{label}</h1>
        </div>
        <nav className="dayswitch" aria-label="Pick a month">
          <Link className="button secondary" href={`/owner/reports/expenses?month=${shiftMonth(month, -1)}`} aria-label="Month before">
            ←
          </Link>
          <Link className="button secondary" href={`/owner/reports/expenses?month=${next}`} aria-label="Next month">
            →
          </Link>
          <a className="button secondary" href={`/owner/export/expenses.csv?month=${month}`}>
            Download CSV
          </a>
        </nav>
      </div>

      <div className="ledger">
        {[...CATEGORIES.map((c) => [CATEGORY_LABELS[c], rows.filter((r) => r.category === c).reduce((t, r) => t + r.amountCents, 0)] as const), ["Total", total] as const].map(
          ([name, cents]) => (
            <div key={name} className="ledger-cell">
              <span className="label">{name}</span>
              <span className="figure">{formatCents(cents)}</span>
            </div>
          ),
        )}
      </div>

      <div className="split">
        <section>
          {rows.length === 0 ? (
            <p className="muted">No receipts this month.</p>
          ) : (
            <table className="cards">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What</th>
                  <th>Who</th>
                  <th className="money">Amount</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const mine = pics.filter((p) => p.receiptId === r.id);
                  return (
                    <tr key={r.id}>
                      <td data-label="Date" className="nowrap">
                        {new Date(`${r.spentOn}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                      </td>
                      <td data-label="What">
                        <b>{CATEGORY_LABELS[r.category]}</b>
                        {r.client && <div className="hint">For {r.client}</div>}
                        {r.note && <div className="hint">{r.note}</div>}
                        {mine.map((p, i) => (
                          <a key={p.id} href={`/photos/${p.id}`} target="_blank" rel="noreferrer" className="hint" style={{ marginRight: 8 }}>
                            Photo{mine.length > 1 ? ` ${i + 1}` : ""}
                          </a>
                        ))}
                      </td>
                      <td data-label="Who">{r.who}</td>
                      <td data-label="Amount" className="money">
                        {formatCents(r.amountCents)}
                      </td>
                      <td className="right">
                        <form action={deleteReceipt} className="plain">
                          <input type="hidden" name="receiptId" value={r.id} />
                          <button className="link danger" aria-label={`Delete ${CATEGORY_LABELS[r.category]} receipt from ${r.spentOn}`}>
                            Delete
                          </button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
        <aside className="rail">
          <section className="ruled">
            <h2>Add a receipt</h2>
            <ActionForm action={addOwnerReceipt} submit="Save receipt">
              <ReceiptFields clients={clientList} today={today} />
            </ActionForm>
          </section>
        </aside>
      </div>
    </>
  );
}
