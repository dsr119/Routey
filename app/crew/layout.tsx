import { eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import TopBar from "@/components/TopBar";

export const dynamic = "force-dynamic";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("employee");
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, user.businessId) });
  return (
    <div className="crew">
      <TopBar title={biz?.name ?? "Routey"} links={[
          { href: "/crew", label: "My route" },
          { href: "/crew/receipts", label: "Receipts" },
        ]} />
      <main>{children}</main>
    </div>
  );
}
