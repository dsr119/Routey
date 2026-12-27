"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { clients, estimateLines, estimates, properties, taxRates } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { depositFrom } from "@/lib/billing";
import { convertToInvoice, createEstimate, refreshEstimateTotals, sendEstimate } from "@/lib/estimates";
import { parseDollars } from "@/lib/money";
import { checkFiles, filesFrom, savePhotos } from "@/lib/photos";
import type { ActionResult } from "@/components/ActionForm";

async function owned(businessId: number, id: number) {
  return db.query.estimates.findFirst({ where: and(eq(estimates.id, id), eq(estimates.businessId, businessId)) });
}
async function ownedOpen(businessId: number, id: number) {
  const e = await owned(businessId, id);
  // Draft and sent estimates can still change; the client sees the latest.
  return e && (e.status === "draft" || e.status === "sent") ? e : null;
}
function refresh(id: number) {
  revalidatePath(`/owner/estimates/${id}`);
  revalidatePath("/owner/estimates");
}

export async function newEstimate(form: FormData) {
  const owner = await requireRole("owner");
  const client = await db.query.clients.findFirst({
    where: and(eq(clients.id, Number(form.get("clientId"))), eq(clients.businessId, owner.businessId)),
  });
  if (!client) return;
  const prop = await db.query.properties.findFirst({ where: eq(properties.clientId, client.id) });
  const est = await createEstimate(owner.businessId, client.id, prop?.id ?? null);
  redirect(`/owner/estimates/${est.id}`);
}

function lineFields(form: FormData) {
  const description = String(form.get("description") ?? "").trim();
  if (!description) return { error: "Describe the work." } as const;
  const quantity = Number(form.get("quantity") || 1);
  if (!Number.isInteger(quantity) || quantity < 1) return { error: "Quantity should be 1 or more." } as const;
  const unitCents = parseDollars(String(form.get("price") ?? ""));
  if (unitCents === null || unitCents <= 0) return { error: "Enter a price, like 450." } as const;
  return { description, quantity, unitCents, taxable: form.get("taxable") === "on" };
}

export async function addEstimateLine(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const est = await ownedOpen(owner.businessId, Number(form.get("estimateId")));
  if (!est) return { error: "This estimate can't be changed anymore." };
  const f = lineFields(form);
  if ("error" in f) return f;
  await db.insert(estimateLines).values({ ...f, estimateId: est.id });
  await refreshEstimateTotals(est.id);
  refresh(est.id);
  return { message: "Added." };
}

export async function updateEstimateLine(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const est = await ownedOpen(owner.businessId, Number(form.get("estimateId")));
  if (!est) return { error: "This estimate can't be changed anymore." };
  const f = lineFields(form);
  if ("error" in f) return f;
  await db
    .update(estimateLines)
    .set(f)
    .where(and(eq(estimateLines.id, Number(form.get("lineId"))), eq(estimateLines.estimateId, est.id)));
  await refreshEstimateTotals(est.id);
  refresh(est.id);
  return { message: "Saved." };
}

export async function removeEstimateLine(form: FormData) {
  const owner = await requireRole("owner");
  const est = await ownedOpen(owner.businessId, Number(form.get("estimateId")));
  if (!est) return;
  await db
    .delete(estimateLines)
    .where(and(eq(estimateLines.id, Number(form.get("lineId"))), eq(estimateLines.estimateId, est.id)));
  await refreshEstimateTotals(est.id);
  refresh(est.id);
}

// Tax rate, deposit and note in one form.
export async function updateEstimateTerms(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const est = await ownedOpen(owner.businessId, Number(form.get("estimateId")));
  if (!est) return { error: "This estimate can't be changed anymore." };
  const rateId = String(form.get("taxRateId"));
  let rateMilli = 0;
  if (rateId !== "none") {
    const rate = await db.query.taxRates.findFirst({
      where: and(eq(taxRates.id, Number(rateId)), eq(taxRates.businessId, owner.businessId)),
    });
    if (!rate) return { error: "Pick a tax rate." };
    rateMilli = rate.rateMilli;
  }
  await db.update(estimates).set({ taxRateMilli: rateMilli }).where(eq(estimates.id, est.id));
  await refreshEstimateTotals(est.id);
  const fresh = await owned(owner.businessId, est.id);
  const deposit = depositFrom(String(form.get("deposit") ?? ""), fresh?.totalCents ?? 0);
  if (deposit === null) return { error: "Enter the deposit as dollars (150) or a percent (25%)." };
  await db
    .update(estimates)
    .set({
      depositCents: Math.min(deposit, fresh?.totalCents ?? 0),
      note: String(form.get("note") ?? "").trim() || null,
    })
    .where(eq(estimates.id, est.id));
  refresh(est.id);
  return { message: "Saved." };
}

export async function addEstimatePhotos(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const est = await owned(owner.businessId, Number(form.get("estimateId")));
  if (!est) return { error: "Estimate not found." };
  const files = filesFrom(form);
  if (files.length === 0) return { error: "Pick a photo first." };
  const bad = checkFiles(files);
  if (bad) return { error: bad };
  await savePhotos(owner.businessId, owner.id, "estimate", { estimateId: est.id }, files);
  refresh(est.id);
  return { message: "Added." };
}

export async function sendEstimateAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const est = await owned(owner.businessId, Number(form.get("estimateId")));
  if (!est) return { error: "Estimate not found." };
  const result = await sendEstimate(est.id);
  refresh(est.id);
  if (!result.ok) return { error: result.error };
  return { message: result.emailError ? `Ready, but not emailed: ${result.emailError}` : "Sent." };
}

export async function convertEstimate(form: FormData) {
  const owner = await requireRole("owner");
  const est = await owned(owner.businessId, Number(form.get("estimateId")));
  if (!est) return;
  const result = await convertToInvoice(est.id);
  if (result.invoiceId) redirect(`/owner/invoices/${result.invoiceId}`);
}

export async function deleteEstimate(form: FormData) {
  const owner = await requireRole("owner");
  const est = await owned(owner.businessId, Number(form.get("estimateId")));
  if (!est || est.status !== "draft") return;
  await db.delete(estimates).where(eq(estimates.id, est.id));
  redirect("/owner/estimates");
}
