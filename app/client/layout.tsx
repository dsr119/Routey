import { eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import TopBar from "@/components/TopBar";

export const dynamic = "force-dynamic";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("client");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, user.businessId) });
  return (
    <div className="client-app">
      <TopBar title={biz?.name ?? "Routey"} links={[{ href: "/client", label: "My account" }]} />
      <main>{children}</main>
    </div>
  );
}
