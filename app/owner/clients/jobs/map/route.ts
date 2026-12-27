import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { jobs, properties } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";

// A map picture of active job locations, fetched from Google on the server
// so the API key never reaches the browser.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "owner") return new Response("Not found", { status: 404 });
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return new Response("No map key", { status: 404 });
  const q = new URL(request.url).searchParams;
  const only = (q.get("ids") ?? "")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  const rows = await db
    .selectDistinct({ id: properties.id, lat: properties.lat, lng: properties.lng })
    .from(jobs)
    .innerJoin(properties, eq(jobs.propertyId, properties.id))
    .where(and(eq(jobs.businessId, user.businessId), eq(jobs.active, true), isNotNull(properties.lat)));
  const points = rows.filter((r) => only.length === 0 || only.includes(r.id)).slice(0, 150);
  if (points.length === 0) return new Response("Nothing to map", { status: 404 });
  const url = new URL("https://maps.googleapis.com/maps/api/staticmap");
  url.searchParams.set("size", "640x480");
  url.searchParams.set("scale", "2");
  url.searchParams.set("maptype", "roadmap");
  url.searchParams.set(
    "markers",
    `size:small|color:0x1d5a30|${points.map((p) => `${p.lat!.toFixed(5)},${p.lng!.toFixed(5)}`).join("|")}`,
  );
  url.searchParams.set("key", key);
  const res = await fetch(url);
  if (!res.ok) return new Response("Map unavailable", { status: 502 });
  return new Response(await res.arrayBuffer(), {
    headers: { "Content-Type": res.headers.get("content-type") ?? "image/png", "Cache-Control": "private, max-age=600" },
  });
}
