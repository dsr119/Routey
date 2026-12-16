import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, invoices } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { shortDateIn, todayIn } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { daysOverdue, invoiceState, STATE_LABELS, summarize, type InvoiceState } from "@/lib/invoice-status";
import { newInvoice, remindAllOverdue } from "@/app/actions/invoices";
import ActionForm from "@/components/ActionForm";

const FILTERS = [
  { key: "unpaid", label: "Unpaid", states: ["not_opened", "opened", "overdue"] },
  { key: "overdue", label: "Overdue", states: ["overdue"] },
  { key: "not_opened", label: "Not opened", states: ["not_opened"] },
  { key: "opened", label: "Opened, not paid", states: ["opened"] },
  { key: "not_sent", label: "Not sent", states: ["not_sent"] },
  { key: "paid", label: "Paid", states: ["paid"] },
  { key: "void", label: "Void", states: ["void"] },
] as const satisfies readonly { key: string; label: string; states: readonly InvoiceState[] }[];
type Filter = (typeof FILTERS)[number];

export default async function Invoices({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const owner = await requireRole("owner");
  const asked = (await searchParams).show;
  const filter: Filter = FILTERS.find((f) => f.key === asked) ?? FILTERS[0];
  const business = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = business?.timezone ?? "America/New_York";
  const now = new Date();

  const all = await db
    .select({
      id: invoices.id,
      number: invoices.number,
      status: invoices.status,
      totalCents: invoices.totalCents,
      createdAt: invoices.createdAt,
      sentAt: invoices.sentAt,
      emailedAt: invoices.emailedAt,
      textedAt: invoices.textedAt,
      dueAt: invoices.dueAt,
      firstViewedAt: invoices.firstViewedAt,
      lastViewedAt: invoices.lastViewedAt,
      viewCount: invoices.viewCount,
      paidAt: invoices.paidAt,
      client: clients.name,
    })
    .from(invoices)
    .innerJoin(clients, eq(invoices.clientId, clients.id))
    .where(eq(invoices.businessId, owner.businessId))
    .orderBy(desc(invoices.number));

  const sum = summarize(all, now, todayIn(tz, now).slice(0, 7), (d) => todayIn(tz, d).slice(0, 7));
  const withState = all.map((r) => ({ ...r, state: invoiceState(r, now) }));
  const counts = Object.fromEntries(
    FILTERS.map((f) => [f.key, withState.filter((r) => (f.states as readonly string[]).includes(r.state)).length]),
  );
  const rows = withState.filter((r) => (filter.states as readonly string[]).includes(r.state));
  // Most overdue first on the overdue list, newest first everywhere else.
  if (filter.key === "overdue") rows.sort((a, b) => (a.dueAt?.getTime() ?? 0) - (b.dueAt?.getTime() ?? 0));
  const total = rows.reduce((s, r) => s + r.totalCents, 0);
  const date = (d: Date | null) => (d ? shortDateIn(tz, d) : "");

  const clientList = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(and(eq(clients.businessId, owner.businessId), eq(clients.active, true)))
    .orderBy(asc(clients.name));

  return (
    <>
      <div className="page-head">
        <h1>Invoices</h1>
        {clientList.length > 0 && (
          <form action={newInvoice} className="row tight">
            <label className="sr-only" htmlFor="new-client">
              Client for a new invoice
            </label>
            <select id="new-client" name="clientId" style={{ width: "auto", maxWidth: 260, margin: 0 }}>
              {clientList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button>New invoice</button>
          </form>
        )}
      </div>

      <div className="ledger">
        <Link href="/owner/invoices?show=unpaid">
          <span className="label">Owed to you</span>
          <span className="figure">{formatCents(sum.owedCents)}</span>
          <span className="muted">{sum.owedCount} unpaid</span>
        </Link>
        <Link href="/owner/invoices?show=overdue" className={sum.overdueCount ? "late" : ""}>
          <span className="label">Overdue</span>
          <span className="figure">{formatCents(sum.overdueCents)}</span>
          <span className="muted">{sum.overdueCount} past due</span>
        </Link>
        <Link href="/owner/invoices?show=paid">
          <span className="label">Paid this month</span>
          <span className="figure">{formatCents(sum.paidMonthCents)}</span>
          <span className="muted">{sum.paidMonthCount} paid</span>
        </Link>
        <Link href="/owner/invoices?show=not_sent">
          <span className="label">Not sent yet</span>
          <span className="figure">{sum.notSentCount}</span>
          <span className="muted">to look over</span>
        </Link>
      </div>

      <nav className="tabs" aria-label="Show invoices">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={`/owner/invoices?show=${f.key}`}
            aria-current={f.key === filter.key ? "page" : undefined}
          >
            {f.label} <span className="count">{counts[f.key]}</span>
          </Link>
        ))}
      </nav>

      {filter.key === "overdue" && rows.length > 0 && (
        <ActionForm action={remindAllOverdue} submit={`Email a reminder to all ${rows.length}`} keep secondary className="bulk-bar">
          <p className="hint" style={{ margin: 0 }}>
            Each client gets one email with their pay link. Clients with no email are skipped.
          </p>
        </ActionForm>
      )}

      {rows.length === 0 ? (
        <p className="muted">No invoices here.</p>
      ) : (
        <div className="scroll">
          <table className="cards">
            <thead>
              <tr>
                <th>#</th>
                <th>Client</th>
                <th>Sent</th>
                <th>Opened</th>
                <th>Due</th>
                <th>Status</th>
                <th className="money">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="Invoice">
                    <Link href={`/owner/invoices/${r.id}`} className="num">
                      <b>{r.number}</b>
                    </Link>
                  </td>
                  <td data-label="Client">
                    <b>{r.client}</b>
                  </td>
                  <td data-label="Sent" className="nowrap">
                    {r.sentAt ? date(r.sentAt) : <span className="muted">Not sent</span>}
                    {r.sentAt && (
                      <div className="hint">
                        {[r.emailedAt && "email", r.textedAt && "text"].filter(Boolean).join(", ") || "not delivered"}
                      </div>
                    )}
                  </td>
                  <td data-label="Opened" className="nowrap">
                    {r.firstViewedAt ? (
                      <>
                        {date(r.firstViewedAt)}
                        {r.viewCount > 1 && <div className="hint">{r.viewCount} times, last {date(r.lastViewedAt)}</div>}
                      </>
                    ) : r.sentAt ? (
                      <span className="muted">No</span>
                    ) : null}
                  </td>
                  <td data-label="Due" className="nowrap">{date(r.dueAt)}</td>
                  <td data-label="Status">
                    <span className={`state ${r.state}`}>
                      {r.state === "overdue"
                        ? `Overdue ${daysOverdue(r.dueAt, now)} day${daysOverdue(r.dueAt, now) === 1 ? "" : "s"}`
                        : r.state === "paid"
                          ? `Paid ${date(r.paidAt)}`
                          : STATE_LABELS[r.state]}
                    </span>
                  </td>
                  <td data-label="Total" className="money">{formatCents(r.totalCents)}</td>
                </tr>
              ))}
              <tr className="total">
                <td colSpan={6}>Total, {rows.length} invoice{rows.length === 1 ? "" : "s"}</td>
                <td className="money">{formatCents(total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="hint" style={{ marginTop: 16, maxWidth: "70ch" }}>
        &ldquo;Opened&rdquo; means someone opened the pay link. Your own views don&apos;t count. It&apos;s a good
        sign the client saw it, not proof.
      </p>
    </>
  );
}
