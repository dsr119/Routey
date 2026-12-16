"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { clients, invoiceLines, invoices, payments, taxRates } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { createInvoice, emailInvoice, refreshTotals, sendInvoice, textInvoice } from "@/lib/invoicing";
import { daysPastDue } from "@/lib/billing";
import { chargeSavedCard, checkReaderPayment, sendReminder, startReaderPayment } from "@/lib/collect";
import { syncPaymentQuietly } from "@/lib/quickbooks";
import { parseDollars } from "@/lib/money";
import type { ActionResult } from "@/components/ActionForm";

async function ownedInvoice(businessId: number, id: number) {
  return db.query.invoices.findFirst({
    where: and(eq(invoices.id, id), eq(invoices.businessId, businessId)),
  });
}

async function ownedDraft(businessId: number, id: number) {
  const invoice = await ownedInvoice(businessId, id);
  return invoice?.status === "draft" ? invoice : null;
}

function lineFields(form: FormData) {
  const description = String(form.get("description") ?? "").trim();
  if (!description) return { error: "Describe the work." } as const;
  const quantity = Number(form.get("quantity") || 1);
  if (!Number.isInteger(quantity) || quantity < 1) return { error: "Quantity should be 1 or more." } as const;
  const unitCents = parseDollars(String(form.get("price") ?? ""));
  if (unitCents === null) return { error: "Enter a price, like 45 or 45.50." } as const;
  return { description, quantity, unitCents, taxable: form.get("taxable") === "on" };
}

function refresh(id: number) {
  revalidatePath(`/owner/invoices/${id}`);
  revalidatePath("/owner/invoices");
}

export async function newInvoice(form: FormData) {
  const owner = await requireRole("owner");
  const client = await db.query.clients.findFirst({
    where: and(eq(clients.id, Number(form.get("clientId"))), eq(clients.businessId, owner.businessId)),
  });
  if (!client) return;
  const invoice = await createInvoice(owner.businessId, client.id);
  redirect(`/owner/invoices/${invoice.id}`);
}

export async function addLine(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedDraft(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Only unsent invoices can be changed." };
  const fields = lineFields(form);
  if ("error" in fields) return fields;
  await db.insert(invoiceLines).values({ ...fields, invoiceId: invoice.id });
  await refreshTotals(invoice.id);
  refresh(invoice.id);
  return { message: "Added." };
}

export async function updateLine(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedDraft(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Only unsent invoices can be changed." };
  const fields = lineFields(form);
  if ("error" in fields) return fields;
  await db
    .update(invoiceLines)
    .set(fields)
    .where(and(eq(invoiceLines.id, Number(form.get("lineId"))), eq(invoiceLines.invoiceId, invoice.id)));
  await refreshTotals(invoice.id);
  refresh(invoice.id);
  return { message: "Saved." };
}

export async function removeLine(form: FormData) {
  const owner = await requireRole("owner");
  const invoice = await ownedDraft(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return;
  await db
    .delete(invoiceLines)
    .where(and(eq(invoiceLines.id, Number(form.get("lineId"))), eq(invoiceLines.invoiceId, invoice.id)));
  await refreshTotals(invoice.id);
  refresh(invoice.id);
}

export async function setInvoiceTax(form: FormData) {
  const owner = await requireRole("owner");
  const invoice = await ownedDraft(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return;
  const rateId = String(form.get("taxRateId"));
  let rateMilli = 0;
  if (rateId !== "none") {
    const rate = await db.query.taxRates.findFirst({
      where: and(eq(taxRates.id, Number(rateId)), eq(taxRates.businessId, owner.businessId)),
    });
    if (!rate) return;
    rateMilli = rate.rateMilli;
  }
  await db.update(invoices).set({ taxRateMilli: rateMilli }).where(eq(invoices.id, invoice.id));
  await refreshTotals(invoice.id);
  refresh(invoice.id);
}

export async function send(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Invoice not found." };
  if (invoice.status === "draft") {
    const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, invoice.id));
    if (lines.some((l) => l.unitCents === 0)) {
      return { error: "Price every line before sending, or remove the $0 lines." };
    }
  }
  const result = await sendInvoice(invoice.id);
  refresh(invoice.id);
  if (!result.ok) return { error: result.error };
  const problems = [
    result.emailError && `not emailed: ${result.emailError}`,
    result.textError && `not texted: ${result.textError}`,
  ].filter(Boolean);
  return { message: problems.length ? `Sent, but ${problems.join(" Also ")}` : "Sent." };
}

export async function emailAgain(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice || invoice.status !== "sent") return { error: "Only unpaid invoices can be emailed." };
  const result = await emailInvoice(invoice.id);
  refresh(invoice.id);
  return result.sent ? { message: "Emailed." } : { error: result.error };
}

export async function textAgain(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice || invoice.status !== "sent") return { error: "Only unpaid invoices can be texted." };
  const result = await textInvoice(invoice.id);
  refresh(invoice.id);
  return result.sent ? { message: "Texted." } : { error: result.error };
}

const METHODS = ["cash", "check", "card", "other"];

export async function markPaid(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Invoice not found." };
  if (invoice.status === "paid" || invoice.status === "void") return { error: "This invoice is closed." };
  if (invoice.totalCents <= 0) return { error: "The invoice total is $0." };
  const method = String(form.get("method"));
  if (!METHODS.includes(method)) return { error: "Pick how they paid." };

  const paymentId = await db.transaction(async (tx) => {
    const [p] = await tx
      .insert(payments)
      .values({
        businessId: owner.businessId,
        invoiceId: invoice.id,
        amountCents: invoice.totalCents,
        method,
      })
      .returning({ id: payments.id });
    await tx
      .update(invoices)
      .set({ status: "paid", paidAt: new Date(), sentAt: invoice.sentAt ?? new Date() })
      .where(eq(invoices.id, invoice.id));
    return p.id;
  });
  await syncPaymentQuietly(paymentId);
  refresh(invoice.id);
  return { message: "Marked paid." };
}

export async function voidInvoice(form: FormData) {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice || invoice.status === "paid") return;
  await db.update(invoices).set({ status: "void" }).where(eq(invoices.id, invoice.id));
  refresh(invoice.id);
}

export async function setInvoiceNote(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedDraft(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Only unsent invoices can be changed." };
  await db
    .update(invoices)
    .set({ note: String(form.get("note") ?? "").trim() || null })
    .where(eq(invoices.id, invoice.id));
  refresh(invoice.id);
  return { message: "Saved." };
}

export async function remind(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Invoice not found." };
  const result = await sendReminder(invoice.id);
  refresh(invoice.id);
  return result.sent ? { message: "Reminder sent." } : { error: result.error };
}

// One reminder to every overdue client with an email.
export async function remindAllOverdue(): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const now = new Date();
  const open = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.businessId, owner.businessId), eq(invoices.status, "sent")));
  const overdue = open.filter((i) => daysPastDue(i, now) > 0);
  let sent = 0;
  for (const inv of overdue) if ((await sendReminder(inv.id)).sent) sent++;
  revalidatePath("/owner/invoices");
  if (overdue.length === 0) return { message: "Nothing is overdue." };
  return sent === overdue.length
    ? { message: `Sent ${sent} reminder${sent === 1 ? "" : "s"}.` }
    : { message: `Sent ${sent} of ${overdue.length}. The rest have no email on file or email isn't set up.` };
}

export async function chargeCard(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Invoice not found." };
  const result = await chargeSavedCard(invoice.id);
  refresh(invoice.id);
  return result.ok ? { message: "Charged. The invoice is paid." } : { error: result.error };
}

export async function chargeOnReader(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Invoice not found." };
  const result = await startReaderPayment(invoice.id);
  refresh(invoice.id);
  return result.ok
    ? { message: "Sent to the reader. Have the client tap or insert their card, then press Check payment." }
    : { error: result.error };
}

export async function checkReader(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const invoice = await ownedInvoice(owner.businessId, Number(form.get("invoiceId")));
  if (!invoice) return { error: "Invoice not found." };
  const result = await checkReaderPayment(invoice.id);
  refresh(invoice.id);
  if (result.paid) return { message: "Paid." };
  return { error: result.error ?? `Not paid yet (Stripe says ${result.status?.replace(/_/g, " ")}).` };
}
