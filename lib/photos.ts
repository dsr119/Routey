import "server-only";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { photos } from "@/db/schema";

export const MAX_PHOTOS = 4;
// Phones shrink pictures before upload (see PhotoPicker), so a real photo is
// well under this. It's a backstop against odd files.
const MAX_BYTES = 3_000_000;
const TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

type Kind = (typeof photos.$inferInsert)["kind"];
type Refs = Partial<Pick<typeof photos.$inferInsert, "propertyId" | "stopId" | "noteId" | "problemReportId" | "receiptId" | "estimateId">>;

// Supabase Storage is used when its URL and service key are set. Otherwise
// the bytes go in the photos table, which needs no extra account.
function storage() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url, key, bucket: process.env.PHOTO_BUCKET ?? "photos" };
}

// The picked files from a form, ignoring the empty entry a browser sends when
// nothing was chosen.
export function filesFrom(form: FormData, name = "photos"): File[] {
  return form
    .getAll(name)
    .filter((f): f is File => typeof f === "object" && f !== null && "size" in f && (f as File).size > 0);
}

export function checkFiles(files: File[]): string | null {
  if (files.length > MAX_PHOTOS) return `Up to ${MAX_PHOTOS} photos at a time.`;
  for (const f of files) {
    if (!TYPES.has(f.type)) return "Photos must be JPG, PNG, WebP or HEIC pictures.";
    if (f.size > MAX_BYTES) return "One of the photos is too big. Try again from the camera.";
  }
  return null;
}

export async function savePhotos(
  businessId: number,
  uploadedBy: number,
  kind: Kind,
  refs: Refs,
  files: File[],
): Promise<void> {
  const s = storage();
  for (const file of files) {
    const bytes = Buffer.from(await file.arrayBuffer());
    let storageKey: string | null = null;
    if (s) {
      storageKey = `${businessId}/${kind}/${Date.now()}-${randomBytes(6).toString("hex")}`;
      const res = await fetch(`${s.url}/storage/v1/object/${s.bucket}/${storageKey}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${s.key}`, "Content-Type": file.type, "x-upsert": "false" },
        body: bytes,
      });
      if (!res.ok) throw new Error(`Photo upload failed (${res.status})`);
    }
    await db.insert(photos).values({
      businessId,
      uploadedBy,
      kind,
      ...refs,
      contentType: file.type,
      sizeBytes: bytes.length,
      data: storageKey ? null : bytes,
      storageKey,
    });
  }
}

export async function photoBytes(photo: typeof photos.$inferSelect): Promise<Buffer | null> {
  if (photo.data) return photo.data;
  const s = storage();
  if (!photo.storageKey || !s) return null;
  const res = await fetch(`${s.url}/storage/v1/object/${s.bucket}/${photo.storageKey}`, {
    headers: { Authorization: `Bearer ${s.key}` },
  });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

export async function deletePhoto(id: number) {
  const [row] = await db.delete(photos).where(eq(photos.id, id)).returning();
  const s = storage();
  if (row?.storageKey && s) {
    await fetch(`${s.url}/storage/v1/object/${s.bucket}/${row.storageKey}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${s.key}` },
    }).catch(() => undefined);
  }
}

// Photo ids for a list, without loading the bytes.
export const photoColumns = {
  id: photos.id,
  kind: photos.kind,
  propertyId: photos.propertyId,
  stopId: photos.stopId,
  noteId: photos.noteId,
  problemReportId: photos.problemReportId,
  receiptId: photos.receiptId,
  createdAt: photos.createdAt,
};
