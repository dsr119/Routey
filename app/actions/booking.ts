"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { appointments, businesses, clients, properties, timeSlots } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { slotTimes } from "@/lib/booking";
import { atLocal } from "@/lib/dates";
import { createEstimate } from "@/lib/estimates";
import { geocode } from "@/lib/geocode";
import { sendEmail } from "@/lib/email";
import type { ActionResult } from "@/components/ActionForm";

async function tzOf(businessId: number) {
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, businessId) });
  return biz?.timezone ?? "America/New_York";
}

export async function addSlots(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const day = String(form.get("day") ?? "");
  const start = String(form.get("start") ?? "");
  const minutes = Number(form.get("minutes"));
  const count = Number(form.get("count") || 1);
  const weeks = Number(form.get("weeks") || 1);
  if (![30, 45, 60, 90, 120].includes(minutes)) return { error: "Pick how long each visit is." };
  if (!Number.isInteger(count) || count < 1 || count > 10) return { error: "Visits in a row should be 1 to 10." };
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 12) return { error: "Weeks should be 1 to 12." };
  const tz = await tzOf(owner.businessId);
  if (!atLocal(day, start, tz)) return { error: "Pick a day and a start time." };
  const times = slotTimes(day, start, minutes, count, weeks, tz, atLocal).filter((t) => t.getTime() > Date.now());
  if (times.length === 0) return { error: "Those times have already passed." };
  const made = await db
    .insert(timeSlots)
    .values(times.map((startsAt) => ({ businessId: owner.businessId, startsAt, minutes })))
    .onConflictDoNothing()
    .returning({ id: timeSlots.id });
  revalidatePath("/owner/calendar");
  const skipped = times.length - made.length;
  return { message: `Opened ${made.length} time${made.length === 1 ? "" : "s"}.${skipped ? ` ${skipped} were already open.` : ""}` };
}

export async function removeSlot(form: FormData) {
  const owner = await requireRole("owner");
  const id = Number(form.get("slotId"));
  const booked = await db.query.appointments.findFirst({
    where: and(eq(appointments.slotId, id), isNull(appointments.canceledAt)),
  });
  if (booked) return;
  // Canceled appointments keep their slot for the record, so only remove empty ones.
  const any = await db.query.appointments.findFirst({ where: eq(appointments.slotId, id) });
  if (any) return;
  await db.delete(timeSlots).where(and(eq(timeSlots.id, id), eq(timeSlots.businessId, owner.businessId)));
  revalidatePath("/owner/calendar");
}

// Clears every open (unbooked) future time.
export async function clearOpenSlots() {
  const owner = await requireRole("owner");
  const future = await db
    .select({ id: timeSlots.id })
    .from(timeSlots)
    .where(and(eq(timeSlots.businessId, owner.businessId), gt(timeSlots.startsAt, new Date())));
  if (future.length) {
    const used = new Set(
      (
        await db
          .select({ slotId: appointments.slotId })
          .from(appointments)
          .where(inArray(appointments.slotId, future.map((f) => f.id)))
      ).map((a) => a.slotId),
    );
    const free = future.filter((f) => !used.has(f.id)).map((f) => f.id);
    if (free.length) await db.delete(timeSlots).where(inArray(timeSlots.id, free));
  }
  revalidatePath("/owner/calendar");
}

export async function setBooking(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const on = form.get("on") === "on";
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  await db
    .update(businesses)
    .set({
      bookingToken: on ? (biz?.bookingToken ?? randomBytes(12).toString("base64url")) : null,
      bookingNote: String(form.get("note") ?? "").trim() || null,
    })
    .where(eq(businesses.id, owner.businessId));
  revalidatePath("/owner/calendar");
  return { message: on ? "Booking is on. Share the link below." : "Booking is off. The old link no longer works." };
}

export async function cancelAppointment(form: FormData) {
  const owner = await requireRole("owner");
  const [appt] = await db
    .update(appointments)
    .set({ canceledAt: new Date() })
    .where(
      and(
        eq(appointments.id, Number(form.get("appointmentId"))),
        eq(appointments.businessId, owner.businessId),
        isNull(appointments.canceledAt),
      ),
    )
    .returning();
  if (appt?.email && form.get("tell") === "on") {
    const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
    const slot = await db.query.timeSlots.findFirst({ where: eq(timeSlots.id, appt.slotId) });
    const at = slot?.startsAt.toLocaleString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: biz?.timezone ?? "America/New_York",
    });
    await sendEmail({
      to: appt.email,
      replyTo: biz?.email,
      subject: `Your estimate visit with ${biz?.name ?? "us"} was canceled`,
      text: `Hi ${appt.name},\n\nWe had to cancel your estimate visit${at ? ` on ${at}` : ""}. Please book another time or reply to this email.\n\n${biz?.name ?? ""}\n${biz?.phone ?? ""}`,
    });
  }
  revalidatePath("/owner/calendar");
}

// Starts an estimate from a booked visit, adding the person as a client first
// if they aren't one yet.
export async function estimateFromAppointment(form: FormData) {
  const owner = await requireRole("owner");
  const appt = await db.query.appointments.findFirst({
    where: and(eq(appointments.id, Number(form.get("appointmentId"))), eq(appointments.businessId, owner.businessId)),
  });
  if (!appt) return;
  if (appt.estimateId) redirect(`/owner/estimates/${appt.estimateId}`);
  let clientId = appt.clientId;
  if (!clientId && appt.email) {
    const match = await db.query.clients.findFirst({
      where: and(eq(clients.businessId, owner.businessId), eq(clients.email, appt.email.toLowerCase())),
    });
    clientId = match?.id ?? null;
  }
  if (!clientId) {
    const [c] = await db
      .insert(clients)
      .values({ businessId: owner.businessId, name: appt.name, email: appt.email?.toLowerCase() ?? null, phone: appt.phone })
      .returning({ id: clients.id });
    clientId = c.id;
  }
  let prop = await db.query.properties.findFirst({
    where: and(eq(properties.clientId, clientId), eq(properties.address, appt.address)),
  });
  if (!prop) {
    const place = await geocode(appt.address);
    [prop] = await db
      .insert(properties)
      .values({
        businessId: owner.businessId,
        clientId,
        address: place?.address ?? appt.address,
        lat: place?.lat ?? null,
        lng: place?.lng ?? null,
      })
      .returning();
  }
  const est = await createEstimate(owner.businessId, clientId, prop.id);
  await db.update(appointments).set({ estimateId: est.id, clientId }).where(eq(appointments.id, appt.id));
  redirect(`/owner/estimates/${est.id}`);
}
