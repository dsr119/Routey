import { and, asc, desc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { businesses, clients, crews, invoices, jobs, properties, receipts, timeEntries, users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { dollars, toCsv } from "@/lib/csv";
import { addDays, hhmmIn, isDay, minutesBetween, todayIn } from "@/lib/dates";
import { invoiceState, STATE_LABELS } from "@/lib/invoice-status";
import { scheduleLabel } from "@/lib/schedule-rules";

// Downloads for the bookkeeper: /owner/export/clients.csv and friends.
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "owner") return new Response("Not found", { status: 404 });
  const b = user.businessId;
  const biz = await db.query.businesses.findFirst({ where: eq(businesses.id, b) });
  const tz = biz?.timezone ?? "America/New_York";
  const q = new URL(request.url).searchParams;
  const file = (await params).file;
  let body: string;

  if (file === "clients.csv") {
    const rows = await db
      .select()
      .from(clients)
      .where(eq(clients.businessId, b))
      .orderBy(asc(clients.name));
    const props = await db.select().from(properties).where(eq(properties.businessId, b));
    body = toCsv(
      ["Name", "Email", "Phone", "Billing address", "Properties", "Tags", "Active"],
      rows.map((c) => [
        c.name,
        c.email,
        c.phone,
        c.billingAddress,
        props.filter((p) => p.clientId === c.id).map((p) => p.address).join(" | "),
        c.tags.join(", "),
        c.active ? "yes" : "no",
      ]),
    );
  } else if (file === "jobs.csv") {
    const rows = await db
      .select({ client: clients.name, address: properties.address, job: jobs, crew: crews.name })
      .from(jobs)
      .innerJoin(properties, eq(jobs.propertyId, properties.id))
      .innerJoin(clients, eq(properties.clientId, clients.id))
      .leftJoin(crews, eq(jobs.crewId, crews.id))
      .where(eq(jobs.businessId, b))
      .orderBy(asc(clients.name));
    body = toCsv(
      ["Client", "Address", "Service", "Price", "How often", "Schedule", "Est. minutes", "Tags", "Taxable", "Active"],
      rows.map((r) => [
        r.client,
        r.address,
        r.job.service,
        dollars(r.job.priceCents),
        r.job.frequency,
        scheduleLabel({ ...r.job, crewName: r.crew }),
        r.job.estimatedMinutes,
        r.job.tags.join(", "),
        r.job.taxable ? "yes" : "no",
        r.job.active ? "yes" : "no",
      ]),
    );
  } else if (file === "invoices.csv") {
    const now = new Date();
    const rows = await db
      .select({ inv: invoices, client: clients.name })
      .from(invoices)
      .innerJoin(clients, eq(invoices.clientId, clients.id))
      .where(eq(invoices.businessId, b))
      .orderBy(desc(invoices.number));
    const d = (x: Date | null) => (x ? todayIn(tz, x) : "");
    body = toCsv(
      ["Number", "Client", "Status", "Created", "Sent", "Due", "Paid", "Subtotal", "Tax", "Total"],
      rows.map(({ inv, client }) => [
        inv.number,
        client,
        STATE_LABELS[invoiceState(inv, now)],
        d(inv.createdAt),
        d(inv.sentAt),
        d(inv.dueAt),
        d(inv.paidAt),
        dollars(inv.subtotalCents),
        dollars(inv.taxCents),
        dollars(inv.totalCents),
      ]),
    );
  } else if (file === "expenses.csv") {
    const month = q.get("month") ?? todayIn(tz).slice(0, 7);
    const start = /^\d{4}-\d{2}$/.test(month) ? `${month}-01` : `${todayIn(tz).slice(0, 7)}-01`;
    const end = new Date(`${start}T12:00:00Z`);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const rows = await db
      .select({ r: receipts, who: users.name, client: clients.name })
      .from(receipts)
      .innerJoin(users, eq(receipts.userId, users.id))
      .leftJoin(clients, eq(receipts.clientId, clients.id))
      .where(and(eq(receipts.businessId, b), gte(receipts.spentOn, start), lt(receipts.spentOn, end.toISOString().slice(0, 10))))
      .orderBy(asc(receipts.spentOn));
    body = toCsv(
      ["Date", "Category", "Amount", "Client", "Who", "Note"],
      rows.map(({ r, who, client }) => [r.spentOn, r.category, dollars(r.amountCents), client, who, r.note]),
    );
  } else if (file === "time.csv") {
    const fromDay = isDay(q.get("from") ?? undefined) ? q.get("from")! : addDays(todayIn(tz), -6);
    const toDay = isDay(q.get("to") ?? undefined) ? q.get("to")! : todayIn(tz);
    const rows = (
      await db
        .select({ t: timeEntries, name: users.name })
        .from(timeEntries)
        .innerJoin(users, eq(timeEntries.userId, users.id))
        .where(
          and(
            eq(timeEntries.businessId, b),
            gte(timeEntries.clockIn, new Date(`${addDays(fromDay, -1)}T00:00:00Z`)),
            lt(timeEntries.clockIn, new Date(`${addDays(toDay, 2)}T00:00:00Z`)),
          ),
        )
        .orderBy(asc(users.name), asc(timeEntries.clockIn))
    ).filter(({ t }) => todayIn(tz, t.clockIn) >= fromDay && todayIn(tz, t.clockIn) <= toDay);
    body = toCsv(
      ["Employee", "Date", "In", "Out", "Hours", "Changed by hand", "Note"],
      rows.map(({ t, name }) => [
        name,
        todayIn(tz, t.clockIn),
        hhmmIn(tz, t.clockIn),
        t.clockOut ? hhmmIn(tz, t.clockOut) : "",
        t.clockOut ? (minutesBetween(t.clockIn, t.clockOut) / 60).toFixed(2) : "",
        t.editedBy ? "yes" : "no",
        t.note,
      ]),
    );
  } else {
    return new Response("Not found", { status: 404 });
  }

  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.replace(".csv", "")}-${todayIn(tz)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
