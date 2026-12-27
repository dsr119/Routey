import "server-only";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { clients, receipts } from "@/db/schema";
import { isDay, todayIn } from "./dates";
import { parseDollars } from "./money";
import { checkFiles, filesFrom, savePhotos } from "./photos";
import type { ActionResult } from "@/components/ActionForm";

export const CATEGORIES = ["fuel", "materials", "other"] as const;
export const CATEGORY_LABELS: Record<string, string> = { fuel: "Fuel", materials: "Materials", other: "Other" };

// Saves a receipt for whoever is logged in. Callers check the role first.
export async function saveReceipt(
  user: { id: number; businessId: number },
  form: FormData,
  tz = "America/New_York",
): Promise<ActionResult> {
  const amountCents = parseDollars(String(form.get("amount") ?? ""));
  if (amountCents === null || amountCents <= 0) return { error: "Enter the amount, like 48.20." };
  const category = String(form.get("category"));
  if (!(CATEGORIES as readonly string[]).includes(category)) return { error: "Pick fuel, materials or other." };
  const clientId = Number(form.get("clientId")) || null;
  if (clientId) {
    const c = await db.query.clients.findFirst({ where: and(eq(clients.id, clientId), eq(clients.businessId, user.businessId)) });
    if (!c) return { error: "That client isn't on file." };
  }
  const asked = String(form.get("spentOn") ?? "");
  const spentOn = isDay(asked) ? asked : todayIn(tz);
  const files = filesFrom(form);
  const bad = checkFiles(files);
  if (bad) return { error: bad };
  const [row] = await db
    .insert(receipts)
    .values({
      businessId: user.businessId,
      userId: user.id,
      amountCents,
      category,
      clientId,
      note: String(form.get("note") ?? "").trim() || null,
      spentOn,
    })
    .returning({ id: receipts.id });
  await savePhotos(user.businessId, user.id, "receipt", { receiptId: row.id }, files);
  revalidatePath("/crew/receipts");
  revalidatePath("/owner/reports/expenses");
  return { message: "Receipt saved." };
}
