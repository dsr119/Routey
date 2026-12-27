import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, estimateLines, estimates, invoiceLines, invoices, taxRates } from "@/db/schema";
import { sendEmail } from "./email";
import { totals } from "./invoice-math";
import { createInvoice, refreshTotals, sendInvoice } from "./invoicing";
import { formatCents } from "./money";
import { appUrl } from "./stripe";

export const ESTIMATE_LABELS: Record<string, string> = {
  draft: "Not sent",
  sent: "Waiting on client",
  accepted: "Accepted",
  declined: "Declined",
  converted: "Invoiced",
};

export function estimateLink(token: string) {
  return `${appUrl()}/estimate/${token}`;
}

export async function createEstimate(businessId: number, clientId: number, propertyId: number | null) {
  const rate = await db.query.taxRates.findFirst({
    where: and(eq(taxRates.businessId, businessId), eq(taxRates.isDefault, true)),
  });
  return db.transaction(async (tx) => {
    const [n] = await tx
      .update(businesses)
      .set({ nextEstimateNumber: sql`${businesses.nextEstimateNumber} + 1` })
      .where(eq(businesses.id, businessId))
      .returning({ next: businesses.nextEstimateNumber });
    const [row] = await tx
      .insert(estimates)
      .values({ businessId, clientId, propertyId, number: n.next - 1, taxRateMilli: rate?.rateMilli ?? 0 })
      .returning();
    return row;
  });
}

export async function refreshEstimateTotals(id: number) {
  const est = await db.query.estimates.findFirst({ where: eq(estimates.id, id) });
  if (!est) return;
  const lines = await db.select().from(estimateLines).where(eq(estimateLines.estimateId, id));
  const t = totals(lines, est.taxRateMilli);
  await db
    .update(estimates)
    .set({
      subtotalCents: t.subtotalCents,
      taxCents: t.taxCents,
      totalCents: t.totalCents,
      // A deposit can't be more than the whole job.
      depositCents: Math.min(est.depositCents, t.totalCents),
    })
    .where(eq(estimates.id, id));
}

export async function estimateWithLines(id: number) {
  const estimate = await db.query.estimates.findFirst({ where: eq(estimates.id, id) });
  if (!estimate) return null;
  const lines = await db.select().from(estimateLines).where(eq(estimateLines.estimateId, id)).orderBy(asc(estimateLines.id));
  const client = await db.query.clients.findFirst({ where: eq(clients.id, estimate.clientId) });
  const business = await db.query.businesses.findFirst({ where: eq(businesses.id, estimate.businessId) });
  return business ? { estimate, lines, client, business } : null;
}

export async function sendEstimate(id: number): Promise<{ ok: boolean; error?: string; emailError?: string }> {
  const d = await estimateWithLines(id);
  if (!d) return { ok: false, error: "Estimate not found." };
  if (d.lines.length === 0 || d.estimate.totalCents <= 0) return { ok: false, error: "Add at least one priced line." };
  const token = d.estimate.publicToken ?? randomBytes(18).toString("base64url");
  await db
    .update(estimates)
    .set({ status: d.estimate.status === "draft" ? "sent" : d.estimate.status, sentAt: new Date(), publicToken: token })
    .where(eq(estimates.id, id));
  if (!d.client?.email) return { ok: true, emailError: "This client has no email. Share the link another way." };
  const result = await sendEmail({
    to: d.client.email,
    replyTo: d.business.email,
    subject: `Estimate #${d.estimate.number} from ${d.business.name}: ${formatCents(d.estimate.totalCents)}`,
    text: [
      `Hi ${d.client.name},`,
      "",
      `Here is our estimate for ${formatCents(d.estimate.totalCents)}.`,
      d.estimate.depositCents > 0 ? `A deposit of ${formatCents(d.estimate.depositCents)} gets you on the schedule.` : "",
      "",
      `See it, accept it, or save it as a PDF: ${estimateLink(token)}`,
      "",
      d.business.name,
      d.business.phone ?? "",
    ]
      .filter((l, i, all) => l !== "" || all[i - 1] !== "")
      .join("\n"),
  });
  return { ok: true, emailError: result.sent ? undefined : result.error };
}

// The client says yes. With a deposit, a deposit invoice goes out right away
// and its pay link is returned so the client can pay on the spot.
export async function acceptEstimate(token: string): Promise<{ payToken?: string; error?: string }> {
  const est = await db.query.estimates.findFirst({ where: eq(estimates.publicToken, token) });
  if (!est || est.status !== "sent") return { error: "This estimate can't be accepted anymore." };
  const [claimed] = await db
    .update(estimates)
    .set({ status: "accepted", acceptedAt: new Date() })
    .where(and(eq(estimates.id, est.id), eq(estimates.status, "sent")))
    .returning();
  if (!claimed) return { error: "This estimate was already answered." };

  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, est.businessId) });
  const client = await db.query.clients.findFirst({ where: eq(clients.id, est.clientId) });
  const notify = biz?.email;
  if (notify) {
    await sendEmail({
      to: notify,
      subject: `${client?.name ?? "A client"} accepted estimate #${est.number}`,
      text: `Estimate #${est.number} for ${formatCents(est.totalCents)} was accepted.\n\n${appUrl()}/owner/estimates/${est.id}`,
    });
  }
  if (est.depositCents <= 0) return {};

  const invoice = await createInvoice(est.businessId, est.clientId, null, { kind: "deposit", estimateId: est.id, taxRateMilli: 0 });
  await db.insert(invoiceLines).values({
    invoiceId: invoice.id,
    description: `Deposit for estimate #${est.number}`,
    quantity: 1,
    unitCents: est.depositCents,
    taxable: false,
  });
  await refreshTotals(invoice.id);
  await db.update(estimates).set({ depositInvoiceId: invoice.id }).where(eq(estimates.id, est.id));
  await sendInvoice(invoice.id);
  const sent = await db.query.invoices.findFirst({ where: eq(invoices.id, invoice.id) });
  return { payToken: sent?.payToken ?? undefined };
}

export async function declineEstimate(token: string): Promise<boolean> {
  const [row] = await db
    .update(estimates)
    .set({ status: "declined", declinedAt: new Date() })
    .where(and(eq(estimates.publicToken, token), eq(estimates.status, "sent")))
    .returning();
  return !!row;
}

// Makes an unsent invoice from the estimate's lines. A paid deposit comes off
// as a credit line, so the client only owes the rest.
export async function convertToInvoice(id: number): Promise<{ invoiceId?: number; error?: string }> {
  const d = await estimateWithLines(id);
  if (!d) return { error: "Estimate not found." };
  if (d.estimate.invoiceId) return { invoiceId: d.estimate.invoiceId };
  if (d.estimate.status === "declined") return { error: "This estimate was declined." };
  const invoice = await createInvoice(d.estimate.businessId, d.estimate.clientId, null, {
    kind: "manual",
    estimateId: d.estimate.id,
    taxRateMilli: d.estimate.taxRateMilli,
  });
  const lines: (typeof invoiceLines.$inferInsert)[] = d.lines.map((l) => ({
    invoiceId: invoice.id,
    description: l.description,
    quantity: l.quantity,
    unitCents: l.unitCents,
    taxable: l.taxable,
  }));
  if (d.estimate.depositInvoiceId) {
    const dep = await db.query.invoices.findFirst({ where: eq(invoices.id, d.estimate.depositInvoiceId) });
    if (dep?.status === "paid") {
      lines.push({
        invoiceId: invoice.id,
        description: `Deposit paid (invoice #${dep.number})`,
        quantity: 1,
        unitCents: -dep.totalCents,
        taxable: false,
      });
    }
  }
  if (lines.length) await db.insert(invoiceLines).values(lines);
  await refreshTotals(invoice.id);
  await db.update(estimates).set({ status: "converted", invoiceId: invoice.id }).where(eq(estimates.id, id));
  return { invoiceId: invoice.id };
}
