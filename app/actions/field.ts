"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  businesses,
  checklistItems,
  crewMembers,
  crewNotes,
  crews,
  photos,
  problemReports,
  properties,
  receipts,
  timeEntries,
  users,
} from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { atLocal, isDay } from "@/lib/dates";
import { checkFiles, deletePhoto, filesFrom, savePhotos } from "@/lib/photos";
import { saveReceipt } from "@/lib/receipts";
import type { ActionResult } from "@/components/ActionForm";

async function tzOf(businessId: number) {
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, businessId) });
  return biz?.timezone ?? "America/New_York";
}

export async function markNoteSeen(form: FormData) {
  const owner = await requireRole("owner");
  await db
    .update(crewNotes)
    .set({ seenAt: new Date() })
    .where(and(eq(crewNotes.id, Number(form.get("noteId"))), eq(crewNotes.businessId, owner.businessId)));
  revalidatePath("/owner", "layout");
}

export async function resolveProblem(form: FormData) {
  const owner = await requireRole("owner");
  const reopen = form.get("reopen") === "1";
  await db
    .update(problemReports)
    .set({ resolvedAt: reopen ? null : new Date() })
    .where(and(eq(problemReports.id, Number(form.get("reportId"))), eq(problemReports.businessId, owner.businessId)));
  revalidatePath("/owner", "layout");
}

// Photos that show the crew what the work looks like at a property.
export async function addPropertyPhotos(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const property = await db.query.properties.findFirst({
    where: and(eq(properties.id, Number(form.get("propertyId"))), eq(properties.businessId, owner.businessId)),
  });
  if (!property) return { error: "Property not found." };
  const files = filesFrom(form);
  if (files.length === 0) return { error: "Pick a photo first." };
  const bad = checkFiles(files);
  if (bad) return { error: bad };
  await savePhotos(owner.businessId, owner.id, "property", { propertyId: property.id }, files);
  revalidatePath(`/owner/clients/${property.clientId}`);
  return { message: "Added. The crew sees these at this stop." };
}

export async function removePhoto(form: FormData) {
  const owner = await requireRole("owner");
  const photo = await db.query.photos.findFirst({
    where: and(eq(photos.id, Number(form.get("photoId"))), eq(photos.businessId, owner.businessId)),
  });
  if (photo) await deletePhoto(photo.id);
  revalidatePath("/owner", "layout");
}

export async function addOwnerReceipt(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  return saveReceipt(owner, form, await tzOf(owner.businessId));
}

export async function deleteReceipt(form: FormData) {
  const owner = await requireRole("owner");
  await db
    .delete(receipts)
    .where(and(eq(receipts.id, Number(form.get("receiptId"))), eq(receipts.businessId, owner.businessId)));
  revalidatePath("/owner/reports/expenses");
}

export async function addChecklistItem(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const text = String(form.get("text") ?? "").trim();
  if (!text) return { error: "Type what needs doing." };
  const crewId = Number(form.get("crewId")) || null;
  if (crewId) {
    const crew = await db.query.crews.findFirst({ where: and(eq(crews.id, crewId), eq(crews.businessId, owner.businessId)) });
    if (!crew) return { error: "Pick a crew." };
  }
  const day = String(form.get("day") ?? "");
  await db.insert(checklistItems).values({
    businessId: owner.businessId,
    crewId,
    day: form.get("when") === "day" && isDay(day) ? day : null,
    text,
  });
  revalidatePath("/owner/team/checklists");
  return { message: "Added." };
}

export async function removeChecklistItem(form: FormData) {
  const owner = await requireRole("owner");
  await db
    .update(checklistItems)
    .set({ active: false })
    .where(and(eq(checklistItems.id, Number(form.get("itemId"))), eq(checklistItems.businessId, owner.businessId)));
  revalidatePath("/owner/team/checklists");
}

function readTimes(form: FormData, tz: string) {
  const day = String(form.get("day") ?? "");
  const start = atLocal(day, String(form.get("start") ?? ""), tz);
  const endText = String(form.get("end") ?? "").trim();
  let end = endText ? atLocal(day, endText, tz) : null;
  // An end before the start means the shift ran past midnight.
  if (start && end && end <= start) end = new Date(end.getTime() + 86_400_000);
  return { day, start, end, endText };
}

// Adds time by hand for one employee or for everyone on a crew.
export async function addTime(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const tz = await tzOf(owner.businessId);
  const { start, end, endText } = readTimes(form, tz);
  if (!start) return { error: "Enter the day and a start time like 07:30." };
  if (endText && !end) return { error: "Enter the end time like 16:00, or leave it blank." };
  const who = String(form.get("who") ?? "");
  let userIds: number[] = [];
  if (who.startsWith("crew:")) {
    const crewId = Number(who.slice(5));
    const crew = await db.query.crews.findFirst({ where: and(eq(crews.id, crewId), eq(crews.businessId, owner.businessId)) });
    if (!crew) return { error: "Pick a crew." };
    userIds = (await db.select({ id: crewMembers.userId }).from(crewMembers).where(eq(crewMembers.crewId, crewId))).map(
      (m) => m.id,
    );
    if (userIds.length === 0) return { error: "Nobody is on that crew." };
  } else {
    const u = await db.query.users.findFirst({
      where: and(eq(users.id, Number(who.replace("user:", ""))), eq(users.businessId, owner.businessId), eq(users.role, "employee")),
    });
    if (!u) return { error: "Pick an employee or a crew." };
    userIds = [u.id];
  }
  const note = String(form.get("note") ?? "").trim() || null;
  await db.insert(timeEntries).values(
    userIds.map((userId) => ({
      businessId: owner.businessId,
      userId,
      clockIn: start,
      clockOut: end,
      editedBy: owner.id,
      note,
    })),
  );
  revalidatePath("/owner/team/time");
  return { message: userIds.length > 1 ? `Added for ${userIds.length} people.` : "Added." };
}

export async function updateTime(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const tz = await tzOf(owner.businessId);
  const { start, end, endText } = readTimes(form, tz);
  if (!start) return { error: "Enter a start time like 07:30." };
  if (endText && !end) return { error: "Enter the end time like 16:00, or leave it blank." };
  await db
    .update(timeEntries)
    .set({ clockIn: start, clockOut: end, editedBy: owner.id })
    .where(and(eq(timeEntries.id, Number(form.get("entryId"))), eq(timeEntries.businessId, owner.businessId)));
  revalidatePath("/owner/team/time");
  return { message: "Saved." };
}

export async function deleteTime(form: FormData) {
  const owner = await requireRole("owner");
  await db
    .delete(timeEntries)
    .where(and(eq(timeEntries.id, Number(form.get("entryId"))), eq(timeEntries.businessId, owner.businessId)));
  revalidatePath("/owner/team/time");
}

