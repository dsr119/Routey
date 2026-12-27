import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { connect } from "@/lib/quickbooks";

// Intuit sends the owner back here with a code to trade for tokens.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "owner") redirect("/");
  const q = new URL(request.url).searchParams;
  const jar = await cookies();
  const expected = jar.get("qbo_state")?.value;
  jar.delete("qbo_state");
  const code = q.get("code");
  const realmId = q.get("realmId");
  if (!expected || q.get("state") !== expected || !code || !realmId) {
    redirect("/owner/settings?qbo=failed#quickbooks");
  }
  try {
    await connect(user.businessId, code, realmId);
  } catch {
    redirect("/owner/settings?qbo=failed#quickbooks");
  }
  redirect("/owner/settings?qbo=connected#quickbooks");
}
