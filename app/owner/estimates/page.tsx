import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, estimates } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { shortDateIn } from "@/lib/dates";
import { ESTIMATE_LABELS } from "@/lib/estimates";
import { formatCents } from "@/lib/money";
import { newEstimate } from "@/app/actions/estimates";

const FILTERS = [
  { key: "open", label: "Open", states: ["draft", "sent"] },
  { key: "accepted", label: "Accepted", states: ["accepted"] },
  { key: "converted", label: "Invoiced", states: ["converted"] },
  { key: "declined", label: "Declined", states: ["declined"] },
] as const;

export default async function Estimates({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const owner = await requireRole("owner");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const asked = (await searchParams).show;
  const filter = FILTERS.find((f) => f.key === asked) ?? FILTERS[0];
  const all = await db
    .select({ e: estimates, client: clients.name })
    .from(estimates)
    .innerJoin(clients, eq(estimates.clientId, clients.id))
    .where(eq(estimates.businessId, owner.businessId))
    .orderBy(desc(estimates.number));
  const rows = all.filter((r) => (filter.states as readonly string[]).includes(r.e.status));
  const clientList = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(and(eq(clients.businessId, owner.businessId), eq(clients.active, true)))
    .orderBy(asc(clients.name));
  const sum = (states: string[]) => all.filter((r) => states.includes(r.e.status)).reduce((t, r) => t + r.e.totalCents, 0);

  return (
    <>
      <div className="page-head">
        <h1>Estimates</h1>
        {clientList.length > 0 && (
          <form action={newEstimate} className="row tight">
            <label className="sr-only" htmlFor="est-client">
              Client for a new estimate
            </label>
            <select id="est-client" name="clientId" style={{ width: "auto", maxWidth: 260, margin: 0 }}>
              {clientList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button>New estimate</button>
          </form>
        )}
      </div>

      <div className="ledger" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        <Link href="/owner/estimates?show=open">
          <span className="label">Waiting on clients</span>
          <span className="figure">{formatCents(sum(["sent"]))}</span>
          <span className="muted">{all.filter((r) => r.e.status === "sent").length} sent</span>
        </Link>
        <Link href="/owner/estimates?show=accepted">
          <span className="label">Accepted, not invoiced</span>
          <span className="figure">{formatCents(sum(["accepted"]))}</span>
          <span className="muted">{all.filter((r) => r.e.status === "accepted").length} to schedule</span>
        </Link>
        <Link href="/owner/estimates?show=converted">
          <span className="label">Won</span>
          <span className="figure">
            {all.filter((r) => ["accepted", "converted"].includes(r.e.status)).length} of{" "}
            {all.filter((r) => r.e.status !== "draft").length}
          </span>
          <span className="muted">sent estimates accepted</span>
        </Link>
      </div>

      <nav className="tabs" aria-label="Show estimates">
        {FILTERS.map((f) => (
          <Link key={f.key} href={`/owner/estimates?show=${f.key}`} aria-current={f.key === filter.key ? "page" : undefined}>
            {f.label}{" "}
            <span className="count">{all.filter((r) => (f.states as readonly string[]).includes(r.e.status)).length}</span>
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <p className="muted">No estimates here.</p>
      ) : (
        <table className="cards">
          <thead>
            <tr>
              <th>#</th>
              <th>Client</th>
              <th>Sent</th>
              <th>Status</th>
              <th className="money">Deposit</th>
              <th className="money">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ e, client }) => (
              <tr key={e.id}>
                <td data-label="Estimate">
                  <Link href={`/owner/estimates/${e.id}`}>
                    <b>{e.number}</b>
                  </Link>
                </td>
                <td data-label="Client">
                  <b>{client}</b>
                </td>
                <td data-label="Sent" className="nowrap">
                  {e.sentAt ? shortDateIn(tz, e.sentAt) : <span className="muted">Not sent</span>}
                </td>
                <td data-label="Status">
                  <span className={`state ${e.status === "sent" ? "opened" : e.status === "accepted" || e.status === "converted" ? "paid" : e.status === "declined" ? "overdue" : "not_sent"}`}>
                    {ESTIMATE_LABELS[e.status]}
                  </span>
                </td>
                <td data-label="Deposit" className="money">
                  {e.depositCents ? formatCents(e.depositCents) : ""}
                </td>
                <td data-label="Total" className="money">
                  {formatCents(e.totalCents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
