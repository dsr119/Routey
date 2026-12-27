import "server-only";
import { and, asc, eq, gt, isNull, lt, notExists } from "drizzle-orm";
import { db } from "@/db";
import { appointments, businesses, timeSlots } from "@/db/schema";
import { addDays, todayIn } from "./dates";
import { sendEmail } from "./email";
import { appUrl } from "./stripe";

export function bookingLink(token: string) {
  return `${appUrl()}/book/${token}`;
}

// Open slots from a couple of hours from now through the next four weeks.
export async function openSlots(businessId: number, now = new Date()) {
  const from = new Date(now.getTime() + 2 * 3600_000);
  const until = new Date(now.getTime() + 28 * 86_400_000);
  return db
    .select()
    .from(timeSlots)
    .where(
      and(
        eq(timeSlots.businessId, businessId),
        gt(timeSlots.startsAt, from),
        lt(timeSlots.startsAt, until),
        notExists(
          db
            .select({ id: appointments.id })
            .from(appointments)
            .where(and(eq(appointments.slotId, timeSlots.id), isNull(appointments.canceledAt))),
        ),
      ),
    )
    .orderBy(asc(timeSlots.startsAt));
}

export type BookingInput = {
  slotId: number;
  name: string;
  email: string | null;
  phone: string | null;
  address: string;
  note: string | null;
  clientId: number | null;
};

const when = (tz: string, at: Date) =>
  at.toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz });

// Books a slot. The unique index on live appointments means only the first
// of two people picking the same time gets it.
export async function book(businessId: number, input: BookingInput): Promise<{ ok: boolean; error?: string; at?: string }> {
  const slot = await db.query.timeSlots.findFirst({
    where: and(eq(timeSlots.id, input.slotId), eq(timeSlots.businessId, businessId)),
  });
  if (!slot || slot.startsAt.getTime() < Date.now() + 3600_000) return { ok: false, error: "That time isn't open anymore. Pick another." };
  try {
    await db.insert(appointments).values({ businessId, ...input });
  } catch {
    return { ok: false, error: "Someone just took that time. Pick another." };
  }
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, businessId) });
  const tz = biz?.timezone ?? "America/New_York";
  const at = when(tz, slot.startsAt);
  if (biz?.email) {
    await sendEmail({
      to: biz.email,
      replyTo: input.email,
      subject: `New estimate visit: ${input.name}, ${at}`,
      text: [
        `${input.name} booked an estimate visit for ${at}.`,
        "",
        `Address: ${input.address}`,
        input.phone ? `Phone: ${input.phone}` : "",
        input.email ? `Email: ${input.email}` : "",
        input.note ? `\nNote: ${input.note}` : "",
        "",
        `${appUrl()}/owner/calendar`,
      ]
        .filter((l) => l !== "")
        .join("\n"),
    });
  }
  if (input.email) {
    await sendEmail({
      to: input.email,
      replyTo: biz?.email,
      subject: `Your estimate visit with ${biz?.name ?? "us"}`,
      text: [
        `Hi ${input.name},`,
        "",
        `You're booked for ${at} at ${input.address}. We'll look over the work and send you an estimate.`,
        "",
        "If you need to change the time, just reply to this email or call us.",
        biz?.name ?? "",
        biz?.phone ?? "",
      ].join("\n"),
    });
  }
  return { ok: true, at };
}

// Slots for a range of days: back-to-back times starting at `start`, repeated
// on the same weekday for `weeks` weeks. Times already open are skipped.
export function slotTimes(firstDay: string, start: string, minutes: number, count: number, weeks: number, tz: string, at: (d: string, t: string, tz: string) => Date | null) {
  const out: Date[] = [];
  for (let w = 0; w < weeks; w++) {
    const day = addDays(firstDay, w * 7);
    const first = at(day, start, tz);
    if (!first) continue;
    for (let i = 0; i < count; i++) out.push(new Date(first.getTime() + i * minutes * 60_000));
  }
  return out;
}

export function monthDays(month: string): string[] {
  const first = `${month}-01`;
  const days: string[] = [];
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) days.push(d);
  return days;
}

export function thisMonth(tz: string) {
  return todayIn(tz).slice(0, 7);
}
