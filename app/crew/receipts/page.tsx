import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { db } from "@/db";
import { clients, photos, receipts } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { todaysRoutes } from "@/lib/crew";
import { addDays } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { CATEGORY_LABELS } from "@/lib/receipts";
import { addReceipt } from "@/app/actions/crew";
import ActionForm from "@/components/ActionForm";
import ReceiptFields from "@/components/ReceiptFields";

export default async function CrewReceipts() {
  const user = await requireRole("employee");
  const { day, routes } = await todaysRoutes(user);
  // Only clients on today's routes, since crews don't see the client list.
  const todayClients = [
    ...new Map(routes.flatMap((r) => r.stops.map((s) => [s.client, s.client]))).keys(),
  ];
  const clientRows = todayClients.length
    ? await db
        .select({ id: clients.id, name: clients.name })
        .from(clients)
        .where(and(eq(clients.businessId, user.businessId), inArray(clients.name, todayClients)))
    : [];
  const mine = await db
    .select()
    .from(receipts)
    .where(and(eq(receipts.userId, user.id), gte(receipts.spentOn, addDays(day, -30))))
    .orderBy(desc(receipts.spentOn), desc(receipts.id));
  const withPhoto = mine.length
    ? new Set(
        (
          await db
            .select({ id: photos.receiptId })
            .from(photos)
            .where(inArray(photos.receiptId, mine.map((r) => r.id)))
        ).map((p) => p.id),
      )
    : new Set<number | null>();

  return (
    <>
      <h1 style={{ fontSize: "var(--fs-3)" }}>Add a receipt</h1>
      <ActionForm action={addReceipt} submit="Save receipt" buttonClass="big">
        <ReceiptFields clients={clientRows} today={day} />
      </ActionForm>

      <h2 className="ruled label" style={{ marginTop: 40 }}>
        Your receipts, last 30 days
      </h2>
      {mine.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <table>
          <tbody>
            {mine.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">
                  {new Date(`${r.spentOn}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                </td>
                <td>
                  {CATEGORY_LABELS[r.category]}
                  {r.note && <div className="hint">{r.note}</div>}
                  {!withPhoto.has(r.id) && <div className="hint">No photo</div>}
                </td>
                <td className="money">{formatCents(r.amountCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
