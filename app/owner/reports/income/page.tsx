import Link from "next/link";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { businesses, invoices, payments, receipts } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { atLocal, todayIn } from "@/lib/dates";
import { formatCents } from "@/lib/money";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default async function Income({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const today = todayIn(tz);
  const asked = Number((await searchParams).year);
  const year = Number.isInteger(asked) && asked > 2000 && asked < 2100 ? asked : Number(today.slice(0, 4));
  const from = atLocal(`${year}-01-01`, "00:00", tz)!;
  const to = atLocal(`${year + 1}-01-01`, "00:00", tz)!;
  const monthOf = (col: unknown) => sql<string>`to_char(${col} at time zone ${tz}, 'MM')`;

  const paid = await db
    .select({ m: monthOf(payments.createdAt), cents: sql<number>`sum(${payments.amountCents})::int`, n: sql<number>`count(*)::int` })
    .from(payments)
    .where(and(eq(payments.businessId, owner.businessId), gte(payments.createdAt, from), lt(payments.createdAt, to)))
    .groupBy(sql`1`);
  const billed = await db
    .select({ m: monthOf(invoices.sentAt), cents: sql<number>`sum(${invoices.totalCents})::int`, tax: sql<number>`sum(${invoices.taxCents})::int` })
    .from(invoices)
    .where(
      and(
        eq(invoices.businessId, owner.businessId),
        sql`${invoices.status} in ('sent', 'paid')`,
        gte(invoices.sentAt, from),
        lt(invoices.sentAt, to),
      ),
    )
    .groupBy(sql`1`);
  const spent = await db
    .select({ m: sql<string>`to_char(${receipts.spentOn}, 'MM')`, cents: sql<number>`sum(${receipts.amountCents})::int` })
    .from(receipts)
    .where(and(eq(receipts.businessId, owner.businessId), gte(receipts.spentOn, `${year}-01-01`), lt(receipts.spentOn, `${year + 1}-01-01`)))
    .groupBy(sql`1`);

  const lastMonth = year < Number(today.slice(0, 4)) ? 12 : year > Number(today.slice(0, 4)) ? 0 : Number(today.slice(5, 7));
  const rows = MONTHS.slice(0, lastMonth).map((name, i) => {
    const mm = String(i + 1).padStart(2, "0");
    const p = paid.find((r) => r.m === mm);
    const b = billed.find((r) => r.m === mm);
    const s = spent.find((r) => r.m === mm);
    return { name, mm, paid: p?.cents ?? 0, payments: p?.n ?? 0, billed: b?.cents ?? 0, tax: b?.tax ?? 0, spent: s?.cents ?? 0 };
  });
  // Skip the empty months before the business started using Routey.
  const firstActive = rows.findIndex((r) => r.paid || r.billed || r.spent);
  if (firstActive > 0) rows.splice(0, firstActive);
  const sum = (k: "paid" | "billed" | "tax" | "spent") => rows.reduce((t, r) => t + r[k], 0);

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Income</span>
          <h1>{year}{lastMonth && year === Number(today.slice(0, 4)) ? " so far" : ""}</h1>
        </div>
        <nav className="dayswitch" aria-label="Pick a year">
          <Link className="button secondary" href={`/owner/reports/income?year=${year - 1}`}>
            ← {year - 1}
          </Link>
          {year < Number(today.slice(0, 4)) && (
            <Link className="button secondary" href={`/owner/reports/income?year=${year + 1}`}>
              {year + 1} →
            </Link>
          )}
        </nav>
      </div>

      <div className="ledger three">
        <div className="ledger-cell">
          <span className="label">Money in</span>
          <span className="figure">{formatCents(sum("paid"))}</span>
          <span className="muted">payments received</span>
        </div>
        <div className="ledger-cell">
          <span className="label">Expenses</span>
          <span className="figure">{formatCents(sum("spent"))}</span>
          <span className="muted">from receipts</span>
        </div>
        <div className="ledger-cell">
          <span className="label">Left over</span>
          <span className="figure">{formatCents(sum("paid") - sum("spent"))}</span>
          <span className="muted">before payroll and taxes</span>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="muted">Nothing yet this year.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Month</th>
              <th className="money">Billed</th>
              <th className="money hide-sm">Sales tax in it</th>
              <th className="money">Money in</th>
              <th className="money">Expenses</th>
              <th className="money">Left over</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.mm}>
                <td>
                  <Link href={`/owner/reports/expenses?month=${year}-${r.mm}`}>{r.name}</Link>
                </td>
                <td className="money">{formatCents(r.billed)}</td>
                <td className="money hide-sm">{formatCents(r.tax)}</td>
                <td className="money">{formatCents(r.paid)}</td>
                <td className="money">{formatCents(r.spent)}</td>
                <td className={`money${r.paid - r.spent < 0 ? " error" : ""}`}>{formatCents(r.paid - r.spent)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Year to date</th>
              <td className="money">{formatCents(sum("billed"))}</td>
              <td className="money hide-sm">{formatCents(sum("tax"))}</td>
              <td className="money">{formatCents(sum("paid"))}</td>
              <td className="money">{formatCents(sum("spent"))}</td>
              <td className="money">{formatCents(sum("paid") - sum("spent"))}</td>
            </tr>
          </tfoot>
        </table>
      )}
      <p className="hint" style={{ marginTop: 16 }}>
        Billed counts invoices by the day they went out. Money in counts payments by the day they came in. Downloads:{" "}
        <a href="/owner/export/invoices.csv">invoices</a>, <a href={`/owner/export/expenses.csv?month=${today.slice(0, 7)}`}>this month&apos;s expenses</a>.
      </p>
    </>
  );
}
