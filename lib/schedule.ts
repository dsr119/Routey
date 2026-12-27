import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { businesses, crews, jobs, routes, stops } from "@/db/schema";
import { fallsOn } from "./schedule-rules";

// The crew's route for the day, made if it doesn't exist yet.
async function routeFor(businessId: number, crewId: number, day: string) {
  const found = await db.query.routes.findFirst({
    where: and(eq(routes.businessId, businessId), eq(routes.crewId, crewId), eq(routes.day, day)),
  });
  if (found) return found;
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, businessId) });
  const [made] = await db
    .insert(routes)
    .values({
      businessId,
      crewId,
      day,
      startAddress: biz?.homeAddress ?? null,
      startLat: biz?.homeLat ?? null,
      startLng: biz?.homeLng ?? null,
      endAddress: biz?.homeAddress ?? null,
      endLat: biz?.homeLat ?? null,
      endLng: biz?.homeLng ?? null,
    })
    .returning();
  return made;
}

// Adds jobs to their crews' routes for a day, skipping any already on a route
// that day. Urgent jobs go first. Returns how many stops were added.
async function place(businessId: number, day: string, picked: { id: number; crewId: number; urgent: boolean }[]) {
  const dayRoutes = await db
    .select({ id: routes.id })
    .from(routes)
    .where(and(eq(routes.businessId, businessId), eq(routes.day, day)));
  const already = dayRoutes.length
    ? new Set(
        (
          await db
            .select({ jobId: stops.jobId })
            .from(stops)
            .where(inArray(stops.routeId, dayRoutes.map((r) => r.id)))
        ).map((s) => s.jobId),
      )
    : new Set<number>();
  const fresh = picked.filter((j) => !already.has(j.id));
  const byCrew = new Map<number, typeof fresh>();
  for (const j of fresh) byCrew.set(j.crewId, [...(byCrew.get(j.crewId) ?? []), j]);

  let added = 0;
  const touched: number[] = [];
  for (const [crewId, list] of byCrew) {
    const route = await routeFor(businessId, crewId, day);
    touched.push(route.id);
    const count = (await db.select({ id: stops.id }).from(stops).where(eq(stops.routeId, route.id))).length;
    list.sort((a, b) => Number(b.urgent) - Number(a.urgent));
    await db.insert(stops).values(
      list.map((j, i) => ({ businessId, routeId: route.id, jobId: j.id, position: count + i + 1 })),
    );
    added += list.length;
  }
  return { added, routeIds: touched };
}

// Repeating and scheduled jobs that have a crew.
export async function fillDay(businessId: number, day: string) {
  const all = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.businessId, businessId), eq(jobs.active, true)));
  const live = await activeCrewIds(businessId);
  const picked = all
    .filter((j) => j.crewId && live.has(j.crewId) && fallsOn(j, day))
    .map((j) => ({ id: j.id, crewId: j.crewId!, urgent: j.urgent }));
  return place(businessId, day, picked);
}

// Every plow ("each storm") job at once. Jobs without a crew go to fallbackCrewId.
export async function stormRun(businessId: number, day: string, fallbackCrewId: number | null) {
  const all = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.businessId, businessId), eq(jobs.active, true), eq(jobs.frequency, "per_storm")));
  const live = await activeCrewIds(businessId);
  const picked = all
    .map((j) => ({ id: j.id, crewId: j.crewId && live.has(j.crewId) ? j.crewId : fallbackCrewId, urgent: j.urgent }))
    .filter((j): j is { id: number; crewId: number; urgent: boolean } => j.crewId !== null);
  const skipped = all.length - picked.length;
  return { ...(await place(businessId, day, picked)), skipped };
}

async function activeCrewIds(businessId: number) {
  const rows = await db
    .select({ id: crews.id })
    .from(crews)
    .where(and(eq(crews.businessId, businessId), eq(crews.active, true)));
  return new Set(rows.map((r) => r.id));
}
