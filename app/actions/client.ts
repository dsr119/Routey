"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { clients, problemReports, properties } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { ownerEmail } from "@/lib/field";
import { sendEmail } from "@/lib/email";
import { checkFiles, filesFrom, savePhotos } from "@/lib/photos";
import { appUrl } from "@/lib/stripe";
import type { ActionResult } from "@/components/ActionForm";

// A client telling the owner something was missed, with optional photos.
export async function reportProblem(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireRole("client");
  if (!user.clientId) return { error: "This login isn't linked to a client." };
  const body = String(form.get("body") ?? "").trim();
  if (!body) return { error: "Tell us what was missed." };
  const propertyId = Number(form.get("propertyId")) || null;
  if (propertyId) {
    const p = await db.query.properties.findFirst({
      where: and(eq(properties.id, propertyId), eq(properties.clientId, user.clientId)),
    });
    if (!p) return { error: "Pick one of your properties." };
  }
  const files = filesFrom(form);
  const bad = checkFiles(files);
  if (bad) return { error: bad };

  const [report] = await db
    .insert(problemReports)
    .values({ businessId: user.businessId, clientId: user.clientId, propertyId, body })
    .returning({ id: problemReports.id });
  await savePhotos(user.businessId, user.id, "problem", { problemReportId: report.id, propertyId }, files);

  const to = await ownerEmail(user.businessId);
  const client = await db.query.clients.findFirst({ where: eq(clients.id, user.clientId) });
  if (to) {
    await sendEmail({
      to,
      subject: `Problem reported by ${client?.name ?? "a client"}`,
      text: `${client?.name} wrote:\n\n${body}\n\n${files.length ? `${files.length} photo(s) attached in Routey.\n\n` : ""}See it: ${appUrl()}/owner/clients/${user.clientId}`,
    });
  }
  revalidatePath("/client");
  return { message: "Thanks. We got it and will be in touch." };
}

export async function setOnTheWayEmails(form: FormData) {
  const user = await requireRole("client");
  if (!user.clientId) return;
  await db
    .update(clients)
    .set({ onTheWayEmails: form.get("on") === "true" })
    .where(and(eq(clients.id, user.clientId), eq(clients.businessId, user.businessId)));
  revalidatePath("/client");
}
