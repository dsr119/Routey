import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, invoiceLines, invoices } from "@/db/schema";
import { daysPastDue, lateFee } from "./billing";
import { sendEmail } from "./email";
import { payLink, recordIntentPayment, refreshTotals } from "./invoicing";
import { formatCents } from "./money";
import { stripe } from "./stripe";

async function load(invoiceId: number) {
  const invoice = await db.query.invoices.findFirst({ where: eq(invoices.id, invoiceId) });
  if (!invoice) return null;
  const client = await db.query.clients.findFirst({ where: eq(clients.id, invoice.clientId) });
  const business = await db.query.businesses.findFirst({ where: eq(businesses.id, invoice.businessId) });
  return client && business ? { invoice, client, business } : null;
}

// A polite "this is overdue" email with the pay link.
export async function sendReminder(invoiceId: number): Promise<{ sent: boolean; error?: string }> {
  const d = await load(invoiceId);
  if (!d || d.invoice.status !== "sent" || !d.invoice.payToken) return { sent: false, error: "Only unpaid invoices get reminders." };
  if (!d.client.email) return { sent: false, error: "This client has no email on file." };
  const late = daysPastDue(d.invoice, new Date());
  const result = await sendEmail({
    to: d.client.email,
    replyTo: d.business.email,
    subject: `Reminder: invoice #${d.invoice.number} from ${d.business.name}, ${formatCents(d.invoice.totalCents)}`,
    text: [
      `Hi ${d.client.name},`,
      "",
      late > 0
        ? `Invoice #${d.invoice.number} for ${formatCents(d.invoice.totalCents)} is ${late} day${late === 1 ? "" : "s"} past due.`
        : `Invoice #${d.invoice.number} for ${formatCents(d.invoice.totalCents)} is still open.`,
      "",
      `Pay online: ${payLink(d.invoice.payToken)}`,
      "",
      "If you've already paid, thank you, and please ignore this.",
      d.business.name,
      d.business.phone ?? "",
    ].join("\n"),
  });
  if (result.sent) {
    await db
      .update(invoices)
      .set({ lastReminderAt: new Date(), reminderCount: d.invoice.reminderCount + 1 })
      .where(eq(invoices.id, invoiceId));
  }
  return result;
}

// Adds the business's late fee to an overdue invoice, once.
export async function applyLateFee(invoiceId: number): Promise<boolean> {
  const d = await load(invoiceId);
  if (!d || d.invoice.status !== "sent" || d.invoice.lateFeeAppliedAt) return false;
  const fee = lateFee(d.invoice.totalCents, d.business.lateFeeCents, d.business.lateFeeMilli);
  if (fee <= 0) return false;
  const [claimed] = await db
    .update(invoices)
    .set({ lateFeeAppliedAt: new Date() })
    .where(and(eq(invoices.id, invoiceId), eq(invoices.status, "sent"), isNull(invoices.lateFeeAppliedAt)))
    .returning({ id: invoices.id });
  if (!claimed) return false;
  await db.insert(invoiceLines).values({ invoiceId, description: "Late fee", quantity: 1, unitCents: fee, taxable: false });
  await refreshTotals(invoiceId);
  return true;
}

// Charges the client's saved card for an unpaid invoice right away.
export async function chargeSavedCard(invoiceId: number): Promise<{ ok: boolean; error?: string }> {
  const s = stripe();
  if (!s) return { ok: false, error: "Stripe isn't set up yet." };
  const d = await load(invoiceId);
  if (!d || d.invoice.status !== "sent") return { ok: false, error: "Only unpaid, sent invoices can be charged." };
  if (!d.client.stripeCustomerId || !d.client.stripePaymentMethodId) return { ok: false, error: "No card on file for this client." };
  try {
    const pi = await s.paymentIntents.create(
      {
        amount: d.invoice.totalCents,
        currency: "usd",
        customer: d.client.stripeCustomerId,
        payment_method: d.client.stripePaymentMethodId,
        off_session: true,
        confirm: true,
        description: `Invoice #${d.invoice.number}`,
        metadata: { invoiceId: String(d.invoice.id), source: "saved_card" },
      },
      { idempotencyKey: `invoice-${d.invoice.id}-saved-${d.invoice.reminderCount}-${d.invoice.totalCents}` },
    );
    if (pi.status === "succeeded") {
      await recordIntentPayment(d.invoice.id, pi, "saved card");
      return { ok: true };
    }
    await db.update(invoices).set({ stripePaymentIntentId: pi.id }).where(eq(invoices.id, d.invoice.id));
    return { ok: false, error: "The bank wants the client to confirm this charge. Send them the pay link instead." };
  } catch (e) {
    return { ok: false, error: `The card was declined: ${(e as Error).message}` };
  }
}

// ---------- Stripe card reader (Terminal, server-driven) ----------

// Registers a WisePOS E or S700 reader using the code it shows on screen.
export async function registerReader(businessId: number, code: string, label: string): Promise<{ ok: boolean; error?: string }> {
  const s = stripe();
  if (!s) return { ok: false, error: "Stripe isn't set up yet." };
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, businessId) });
  if (!biz) return { ok: false, error: "Business not found." };
  try {
    let location = biz.terminalLocationId;
    if (!location) {
      const parts = (biz.address ?? "").split(",").map((p) => p.trim());
      const stateZip = (parts[2] ?? "").split(" ");
      const loc = await s.terminal.locations.create({
        display_name: biz.name,
        address: { line1: parts[0] || biz.name, city: parts[1] || "", state: stateZip[0] || "", postal_code: stateZip[1] || "", country: "US" },
      });
      location = loc.id;
    }
    const reader = await s.terminal.readers.create({ registration_code: code.trim(), label: label || "Card reader", location });
    await db
      .update(businesses)
      .set({ terminalLocationId: location, terminalReaderId: reader.id, terminalReaderLabel: reader.label ?? label })
      .where(eq(businesses.id, businessId));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Stripe couldn't add the reader: ${(e as Error).message}` };
  }
}

// Sends the invoice amount to the reader. The client then taps or inserts.
export async function startReaderPayment(invoiceId: number): Promise<{ ok: boolean; error?: string }> {
  const s = stripe();
  if (!s) return { ok: false, error: "Stripe isn't set up yet." };
  const d = await load(invoiceId);
  if (!d || d.invoice.status !== "sent") return { ok: false, error: "Send the invoice first." };
  if (!d.business.terminalReaderId) return { ok: false, error: "Add a card reader on the Settings page first." };
  try {
    const pi = await s.paymentIntents.create({
      amount: d.invoice.totalCents,
      currency: "usd",
      allowed_payment_method_types: ["card_present"],
      capture_method: "automatic",
      description: `Invoice #${d.invoice.number}`,
      metadata: { invoiceId: String(d.invoice.id), source: "reader" },
    });
    await db.update(invoices).set({ stripePaymentIntentId: pi.id }).where(eq(invoices.id, d.invoice.id));
    await s.terminal.readers.processPaymentIntent(d.business.terminalReaderId, { payment_intent: pi.id });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `The reader didn't take it: ${(e as Error).message}` };
  }
}

// Looks at the reader payment and marks the invoice paid once it went through.
export async function checkReaderPayment(invoiceId: number): Promise<{ paid: boolean; status?: string; error?: string }> {
  const s = stripe();
  const d = await load(invoiceId);
  if (!s || !d?.invoice.stripePaymentIntentId) return { paid: false, error: "No card payment started." };
  if (d.invoice.status === "paid") return { paid: true };
  const pi = await s.paymentIntents.retrieve(d.invoice.stripePaymentIntentId);
  if (pi.status === "succeeded") {
    await recordIntentPayment(d.invoice.id, pi, pi.metadata?.source === "reader" ? "card reader" : "card");
    return { paid: true };
  }
  return { paid: false, status: pi.status };
}
