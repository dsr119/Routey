import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { authorizeUrl, qboConfigured } from "@/lib/quickbooks";

// Sends the owner to Intuit to allow Routey into their QuickBooks.
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "owner") redirect("/");
  if (!qboConfigured()) redirect("/owner/settings?qbo=not-set-up#quickbooks");
  const state = randomBytes(16).toString("hex");
  (await cookies()).set("qbo_state", state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: process.env.NODE_ENV === "production" });
  redirect(authorizeUrl(state));
}
