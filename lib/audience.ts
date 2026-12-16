import "server-only";
import { and, arrayContains, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { clients, jobs, properties } from "@/db/schema";

export type Audience = { kind: "client"; id: number } | { kind: "tag"; tag: string } | { kind: "how"; how: string } | { kind: "all" };

export function parseAudience(p: { client?: string; tag?: string; how?: string; all?: string }): Audience | null {
  if (p.client && Number.isInteger(Number(p.client))) return { kind: "client", id: Number(p.client) };
  if (p.tag) return { kind: "tag", tag: p.tag.toLowerCase() };
  if (p.how && ["weekly", "biweekly", "one_time", "per_storm"].includes(p.how)) return { kind: "how", how: p.how };
  if (p.all) return { kind: "all" };
  return null;
}

export const HOW_GROUPS: Record<string, string> = {
  weekly: "Weekly clients",
  biweekly: "Every-two-weeks clients",
  per_storm: "Plow clients",
  one_time: "Clients with one-time jobs",
};

export function audienceLabel(a: Audience, clientName?: string): string {
  if (a.kind === "client") return clientName ?? "One client";
  if (a.kind === "tag") return `Clients tagged ${a.tag}`;
  if (a.kind === "how") return HOW_GROUPS[a.how] ?? "A group";
  return "All active clients";
}

// Active clients in the group, with and without an email address.
export async function audienceClients(businessId: number, a: Audience) {
  let where = and(eq(clients.businessId, businessId), eq(clients.active, true));
  if (a.kind === "client") where = and(eq(clients.businessId, businessId), eq(clients.id, a.id));
  if (a.kind === "tag") where = and(where, arrayContains(clients.tags, [a.tag]));
  if (a.kind === "how") {
    const ids = await db
      .selectDistinct({ id: properties.clientId })
      .from(jobs)
      .innerJoin(properties, eq(jobs.propertyId, properties.id))
      .where(and(eq(jobs.businessId, businessId), eq(jobs.active, true), eq(jobs.frequency, a.how as "weekly")));
    if (ids.length === 0) return [];
    where = and(where, inArray(clients.id, ids.map((r) => r.id)));
  }
  return db
    .select({ id: clients.id, name: clients.name, email: clients.email })
    .from(clients)
    .where(where)
    .orderBy(asc(clients.name));
}
