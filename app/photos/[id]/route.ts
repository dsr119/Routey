import { eq } from "drizzle-orm";
import { db } from "@/db";
import { photos, problemReports, properties } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { photoBytes } from "@/lib/photos";

// Serves one photo to someone allowed to see it. Owners see every photo in
// their business. Crews see property, stop and note photos. Clients see
// photos of their own properties and their own problem reports.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const user = await getCurrentUser();
  if (!user || !Number.isInteger(id)) return new Response("Not found", { status: 404 });
  const photo = await db.query.photos.findFirst({ where: eq(photos.id, id) });
  if (!photo || photo.businessId !== user.businessId) return new Response("Not found", { status: 404 });

  let allowed = user.role === "owner";
  if (user.role === "employee") allowed = photo.kind === "property" || photo.kind === "stop" || photo.kind === "note";
  if (user.role === "client" && user.clientId) {
    if (photo.kind === "property" && photo.propertyId) {
      const p = await db.query.properties.findFirst({ where: eq(properties.id, photo.propertyId) });
      allowed = p?.clientId === user.clientId;
    } else if (photo.kind === "problem" && photo.problemReportId) {
      const r = await db.query.problemReports.findFirst({ where: eq(problemReports.id, photo.problemReportId) });
      allowed = r?.clientId === user.clientId;
    }
  }
  if (!allowed) return new Response("Not found", { status: 404 });

  const bytes = await photoBytes(photo);
  if (!bytes) return new Response("Photo missing", { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": photo.contentType,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
