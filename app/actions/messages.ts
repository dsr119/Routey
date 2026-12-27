"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, messages } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { audienceClients, audienceLabel, parseAudience } from "@/lib/audience";
import { sendEmail } from "@/lib/email";
import type { ActionResult } from "@/components/ActionForm";

export async function sendGroupEmail(_: ActionResult, form: FormData): Promise<ActionResult> {
  const owner = await requireRole("owner");
  const audience = parseAudience({
    client: String(form.get("client") ?? "") || undefined,
    tag: String(form.get("tag") ?? "") || undefined,
    how: String(form.get("how") ?? "") || undefined,
    all: String(form.get("all") ?? "") || undefined,
  });
  if (!audience) return { error: "Pick who it goes to." };
  const subject = String(form.get("subject") ?? "").trim();
  const body = String(form.get("body") ?? "").trim();
  if (!subject) return { error: "Add a subject." };
  if (!body) return { error: "Write the message." };
  if (subject.length > 200 || body.length > 10_000) return { error: "That message is too long." };

  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, owner.businessId) });
  const list = (await audienceClients(owner.businessId, audience)).filter((c) => c.email);
  if (list.length === 0) return { error: "Nobody in that group has an email address." };

  let sent = 0;
  let failed = 0;
  let firstError: string | undefined;
  for (const c of list) {
    const r = await sendEmail({
      to: c.email!,
      replyTo: biz?.email,
      subject,
      text: `${body}\n\n${biz?.name ?? ""}${biz?.phone ? `\n${biz.phone}` : ""}`,
    });
    if (r.sent) sent++;
    else {
      failed++;
      firstError ??= r.error;
    }
  }
  await db.insert(messages).values({
    businessId: owner.businessId,
    sentBy: owner.id,
    audience: audienceLabel(audience, audience.kind === "client" ? list[0]?.name : undefined),
    subject,
    body,
    sentCount: sent,
    failedCount: failed,
  });
  revalidatePath("/owner/clients/email");
  if (sent === 0) return { error: `Not sent: ${firstError ?? "email failed."}` };
  return {
    message: failed ? `Sent to ${sent}. ${failed} didn't go (${firstError}).` : `Sent to ${sent} client${sent === 1 ? "" : "s"}.`,
  };
}
