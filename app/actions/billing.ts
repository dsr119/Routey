"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { clients, servicePlans } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { parseDollars } from "@/lib/money";
import type { ActionResult } from "@/components/ActionForm";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function ownedClient(businessId: number, id: number) {
  return db.query.clients.findFirst({ where: and(eq(clients.id, id), eq(clients.businessId, businessId)) });
}

export async function setClientBilling(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const client = await ownedClient(owner.businessId, Number(form.get("clientId")));
  if (!client) return { error: "Client not found." };
  const raw = String(form.get("termsDays") ?? "").trim();
  const termsDays = raw === "" ? null : Number(raw);
  if (termsDays !== null && (!Number.isInteger(termsDays) || termsDays < 0 || termsDays > 120)) {
    return { error: "Days to pay should be a number from 0 to 120, or blank for your usual." };
  }
  await db
    .update(clients)
    .set({ termsDays, invoiceNote: String(form.get("invoiceNote") ?? "").trim() || null })
    .where(eq(clients.id, client.id));
  revalidatePath(`/owner/clients/${client.id}`);
  return { message: "Saved." };
}

export async function forgetCard(form: FormData) {
  const owner = await requireRole("owner");
  const client = await ownedClient(owner.businessId, Number(form.get("clientId")));
  if (!client) return;
  await db.update(clients).set({ stripePaymentMethodId: null, savedCardLabel: null }).where(eq(clients.id, client.id));
  revalidatePath(`/owner/clients/${client.id}`);
}

export async function addPlan(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const client = await ownedClient(owner.businessId, Number(form.get("clientId")));
  if (!client) return { error: "Client not found." };
  const name = String(form.get("name") ?? "").trim();
  if (!name) return { error: "Name the plan, like Spring cleanup or Winter plowing." };
  const amountCents = parseDollars(String(form.get("amount") ?? ""));
  if (amountCents === null || amountCents <= 0) return { error: "Enter the amount to bill, like 120." };
  const everyMonths = Number(form.get("everyMonths"));
  if (![1, 2, 3, 6, 12].includes(everyMonths)) return { error: "Pick how often to bill." };
  const nextBillOn = String(form.get("nextBillOn") ?? "");
  if (!DAY.test(nextBillOn)) return { error: "Pick the first billing day." };
  const endsOn = String(form.get("endsOn") ?? "") || null;
  if (endsOn && (!DAY.test(endsOn) || endsOn < nextBillOn)) return { error: "The end day should come after the first bill." };
  await db.insert(servicePlans).values({
    businessId: owner.businessId,
    clientId: client.id,
    name,
    amountCents,
    everyMonths,
    nextBillOn,
    endsOn,
    taxable: form.get("taxable") === "on",
  });
  revalidatePath(`/owner/clients/${client.id}`);
  return { message: "Plan added. Routey bills it on the day it comes due." };
}

export async function stopPlan(form: FormData) {
  const owner = await requireRole("owner");
  const [row] = await db
    .update(servicePlans)
    .set({ active: false })
    .where(and(eq(servicePlans.id, Number(form.get("planId"))), eq(servicePlans.businessId, owner.businessId)))
    .returning();
  if (row) revalidatePath(`/owner/clients/${row.clientId}`);
}
