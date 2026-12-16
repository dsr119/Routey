"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { checklistChecks, checklistItems, crewMembers, crewNotes, jobs, stops, timeEntries } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { openTimeEntry, stopForEmployee, todaysRoutes } from "@/lib/crew";
import { notifyNextStop, reportIfRouteFinished } from "@/lib/field";
import { afterStopDone } from "@/lib/invoicing";
import { checkFiles, filesFrom, savePhotos } from "@/lib/photos";
import { saveReceipt } from "@/lib/receipts";
import type { ActionResult } from "@/components/ActionForm";

export async function clockIn() {
  const user = await requireRole("employee");
  if (!(await openTimeEntry(user.id))) {
    await db
      .insert(timeEntries)
      .values({ businessId: user.businessId, userId: user.id, clockIn: new Date() });
    // The first client on each of today's routes hears the crew is coming.
    const { routes } = await todaysRoutes(user);
    for (const r of routes) await notifyNextStop(r.id);
  }
  revalidatePath("/crew");
}

export async function clockOut() {
  const user = await requireRole("employee");
  const entry = await openTimeEntry(user.id);
  if (entry) {
    await db.update(timeEntries).set({ clockOut: new Date() }).where(eq(timeEntries.id, entry.id));
  }
  revalidatePath("/crew");
}

export async function arrive(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireRole("employee");
  if (!(await openTimeEntry(user.id))) return { error: "Clock in first." };
  const stop = await stopForEmployee(user, Number(form.get("stopId")));
  if (!stop) return { error: "That stop isn't on your route." };
  if (stop.status !== "waiting") return undefined;

  const onSite = await db.query.stops.findFirst({
    where: and(eq(stops.routeId, stop.routeId), eq(stops.status, "on_site")),
  });
  if (onSite) return { error: "Finish the stop you're at first." };

  await db
    .update(stops)
    .set({ status: "on_site", arrivedAt: new Date() })
    .where(and(eq(stops.id, stop.id), eq(stops.status, "waiting")));
  revalidatePath("/crew");
  return undefined;
}

export async function finish(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireRole("employee");
  const stop = await stopForEmployee(user, Number(form.get("stopId")));
  if (!stop) return { error: "That stop isn't on your route." };
  if (stop.status !== "on_site") return undefined;

  const extra = String(form.get("extraWork") ?? "").trim() || null;
  const [updated] = await db
    .update(stops)
    .set({ status: "done", doneAt: new Date(), extraWorkNote: extra })
    .where(and(eq(stops.id, stop.id), eq(stops.status, "on_site")))
    .returning({ id: stops.id });
  // Only the request that actually flipped the stop to done bills it.
  if (updated) {
    await afterStopDone(stop.id);
    await notifyNextStop(stop.routeId);
    await reportIfRouteFinished(stop.routeId);
  }
  revalidatePath("/crew");
  return undefined;
}

export async function couldNotFinish(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireRole("employee");
  const stop = await stopForEmployee(user, Number(form.get("stopId")));
  if (!stop) return { error: "That stop isn't on your route." };
  if (stop.status === "done" || stop.status === "not_done") return undefined;
  const reason = String(form.get("reason") ?? "").trim();
  if (!reason) return { error: "Say why, so the owner knows." };
  const files = filesFrom(form);
  const bad = checkFiles(files);
  if (bad) return { error: bad };

  await db
    .update(stops)
    .set({ status: "not_done", doneAt: new Date(), notDoneReason: reason })
    .where(eq(stops.id, stop.id));
  const propertyId = await propertyOfStop(stop.jobId);
  await savePhotos(user.businessId, user.id, "stop", { stopId: stop.id, propertyId }, files);
  await notifyNextStop(stop.routeId);
  await reportIfRouteFinished(stop.routeId);
  revalidatePath("/crew");
  return undefined;
}

async function propertyOfStop(jobId: number): Promise<number | null> {
  const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
  return job?.propertyId ?? null;
}

// A note to the owner about the property at a stop, with optional photos.
export async function addNote(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireRole("employee");
  const stop = await stopForEmployee(user, Number(form.get("stopId")));
  if (!stop) return { error: "That stop isn't on your route." };
  const body = String(form.get("body") ?? "").trim();
  const files = filesFrom(form);
  if (!body && files.length === 0) return { error: "Write a note or add a photo." };
  const bad = checkFiles(files);
  if (bad) return { error: bad };
  const propertyId = await propertyOfStop(stop.jobId);
  if (!propertyId) return { error: "That stop has no property." };
  const [note] = await db
    .insert(crewNotes)
    .values({ businessId: user.businessId, propertyId, stopId: stop.id, userId: user.id, body: body || "(photos)" })
    .returning({ id: crewNotes.id });
  await savePhotos(user.businessId, user.id, "note", { noteId: note.id, propertyId, stopId: stop.id }, files);
  revalidatePath("/crew");
  return { message: "Sent to the owner." };
}

// Ticks or unticks one item on the crew's list for today.
export async function toggleCheck(form: FormData) {
  const user = await requireRole("employee");
  const itemId = Number(form.get("itemId"));
  const crewId = Number(form.get("crewId"));
  const onCrew = await db.query.crewMembers.findFirst({
    where: and(eq(crewMembers.crewId, crewId), eq(crewMembers.userId, user.id)),
  });
  const item = await db.query.checklistItems.findFirst({
    where: and(eq(checklistItems.id, itemId), eq(checklistItems.businessId, user.businessId)),
  });
  if (!onCrew || !item) return;
  const { day } = await todaysRoutes(user);
  const key = and(eq(checklistChecks.itemId, itemId), eq(checklistChecks.crewId, crewId), eq(checklistChecks.day, day));
  const existing = await db.query.checklistChecks.findFirst({ where: key });
  if (existing) await db.delete(checklistChecks).where(key);
  else await db.insert(checklistChecks).values({ itemId, crewId, day, userId: user.id }).onConflictDoNothing();
  revalidatePath("/crew");
}

// A fuel or materials receipt from the crew.
export async function addReceipt(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireRole("employee");
  const { tz } = await todaysRoutes(user);
  return saveReceipt(user, form, tz);
}
