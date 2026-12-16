import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, crewNotes, crews, jobs, properties, routes, stops, users } from "@/db/schema";
import { minutesBetween, timeIn } from "./dates";
import { sendEmail } from "./email";

async function businessOf(businessId: number) {
  return db.query.businesses.findFirst({ where: eq(businesses.id, businessId) });
}

// Where owner notices go: the business email, or else the owner's login email.
export async function ownerEmail(businessId: number): Promise<string | null> {
  const biz = await businessOf(businessId);
  if (biz?.email) return biz.email;
  const owner = await db.query.users.findFirst({
    where: and(eq(users.businessId, businessId), eq(users.role, "owner")),
  });
  return owner?.email ?? null;
}

// Emails the client at the next waiting stop that the crew is on the way.
// Each stop gets at most one, and clients can turn them off.
export async function notifyNextStop(routeId: number): Promise<void> {
  const route = await db.query.routes.findFirst({ where: eq(routes.id, routeId) });
  if (!route) return;
  const [next] = await db
    .select({
      stopId: stops.id,
      status: stops.status,
      sentAt: stops.onTheWaySentAt,
      email: clients.email,
      name: clients.name,
      wants: clients.onTheWayEmails,
      address: properties.address,
      service: jobs.service,
    })
    .from(stops)
    .innerJoin(jobs, eq(stops.jobId, jobs.id))
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .innerJoin(clients, eq(properties.clientId, clients.id))
    .where(and(eq(stops.routeId, routeId), inArray(stops.status, ["waiting", "on_site"])))
    .orderBy(asc(stops.position))
    .limit(1);
  if (!next || next.status !== "waiting" || next.sentAt || !next.wants || !next.email) return;

  // Claim the stop first so two quick taps never send two emails.
  const [claimed] = await db
    .update(stops)
    .set({ onTheWaySentAt: new Date() })
    .where(and(eq(stops.id, next.stopId), isNull(stops.onTheWaySentAt)))
    .returning({ id: stops.id });
  if (!claimed) return;

  const biz = await businessOf(route.businessId);
  await sendEmail({
    to: next.email,
    replyTo: biz?.email,
    subject: `${biz?.name ?? "Your crew"} is on the way`,
    text: [
      `Hi ${next.name},`,
      "",
      `Our crew is headed to ${next.address} now for ${next.service.toLowerCase()}.`,
      "",
      "You don't need to do anything. If something's in the way, like a car in the driveway, a quick move helps.",
      "",
      biz?.name ?? "",
      biz?.phone ?? "",
      "",
      "To stop these emails, log in and turn off \"on the way\" emails.",
    ].join("\n"),
  });
}

// The end-of-route summary: what got done, how long it took against the
// estimate, extras, misses and notes.
export async function routeReport(routeId: number) {
  const route = await db.query.routes.findFirst({ where: eq(routes.id, routeId) });
  if (!route) return null;
  const crew = await db.query.crews.findFirst({ where: eq(crews.id, route.crewId) });
  const biz = await businessOf(route.businessId);
  const tz = biz?.timezone ?? "America/New_York";
  const list = await db
    .select({
      id: stops.id,
      status: stops.status,
      arrivedAt: stops.arrivedAt,
      doneAt: stops.doneAt,
      extra: stops.extraWorkNote,
      reason: stops.notDoneReason,
      client: clients.name,
      address: properties.address,
      service: jobs.service,
      estimate: jobs.estimatedMinutes,
    })
    .from(stops)
    .innerJoin(jobs, eq(stops.jobId, jobs.id))
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .innerJoin(clients, eq(properties.clientId, clients.id))
    .where(eq(stops.routeId, routeId))
    .orderBy(asc(stops.position));
  const notes = list.length
    ? await db
        .select({ stopId: crewNotes.stopId, body: crewNotes.body })
        .from(crewNotes)
        .where(inArray(crewNotes.stopId, list.map((s) => s.id)))
    : [];
  const rows = list.map((s) => ({
    ...s,
    actual: s.arrivedAt && s.doneAt ? minutesBetween(s.arrivedAt, s.doneAt) : null,
    notes: notes.filter((n) => n.stopId === s.id).map((n) => n.body),
  }));
  return { route, crew, biz, tz, rows };
}

export function reportText(r: NonNullable<Awaited<ReturnType<typeof routeReport>>>): string {
  const done = r.rows.filter((s) => s.status === "done");
  const missed = r.rows.filter((s) => s.status === "not_done");
  const est = done.reduce((t, s) => t + (s.estimate ?? 0), 0);
  const actual = done.reduce((t, s) => t + (s.actual ?? 0), 0);
  const lines = [
    `${r.crew?.name ?? "Crew"} finished ${done.length} of ${r.rows.length} stops on ${r.route.day}.`,
    `Time on site: ${actual} min (estimated ${est} min).`,
    "",
  ];
  r.rows.forEach((s, i) => {
    const time =
      s.arrivedAt && s.doneAt ? `${timeIn(r.tz, s.arrivedAt)}-${timeIn(r.tz, s.doneAt)}, ${s.actual} min` : "";
    lines.push(
      `${i + 1}. ${s.client}, ${s.address}: ${s.status === "done" ? "done" : s.status === "not_done" ? "NOT DONE" : "not started"}` +
        (time ? ` (${time}${s.estimate ? `, est ${s.estimate}` : ""})` : ""),
    );
    if (s.extra) lines.push(`   Extra work to price: ${s.extra}`);
    if (s.reason) lines.push(`   Why not: ${s.reason}`);
    s.notes.forEach((n) => lines.push(`   Note: ${n}`));
  });
  if (missed.length) lines.push("", `${missed.length} stop${missed.length === 1 ? "" : "s"} need rescheduling.`);
  return lines.join("\n");
}

// Sends the owner the route report once every stop is finished.
export async function reportIfRouteFinished(routeId: number): Promise<void> {
  const open = await db.query.stops.findFirst({
    where: and(eq(stops.routeId, routeId), inArray(stops.status, ["waiting", "on_site"])),
  });
  if (open) return;
  const [claimed] = await db
    .update(routes)
    .set({ reportSentAt: new Date() })
    .where(and(eq(routes.id, routeId), isNull(routes.reportSentAt)))
    .returning({ businessId: routes.businessId });
  if (!claimed) return;
  const r = await routeReport(routeId);
  const to = await ownerEmail(claimed.businessId);
  if (!r || !to) return;
  await sendEmail({
    to,
    subject: `${r.crew?.name ?? "Route"} finished: ${r.rows.filter((s) => s.status === "done").length} of ${r.rows.length} stops`,
    text: reportText(r),
  });
}
