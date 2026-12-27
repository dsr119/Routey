import "server-only";
import { and, eq, lte } from "drizzle-orm";
import { db } from "@/db";
import { businesses, invoiceLines, invoices, servicePlans, syncLog } from "@/db/schema";
import { addMonths, lateFeeDue, reminderDue } from "./billing";
import { applyLateFee, sendReminder } from "./collect";
import { addDays, todayIn } from "./dates";
import { createInvoice, refreshTotals, sendInvoice } from "./invoicing";
import { fillDay } from "./schedule";

export type DailyResult = {
  plansBilled: number;
  lateFees: number;
  reminders: number;
  stopsAdded: number;
  errors: string[];
};

// Bills one plan period. The plan is moved forward first, so a second run on
// the same day (or two runs at once) can't bill it twice.
async function billPlan(plan: typeof servicePlans.$inferSelect, holdInvoices: boolean): Promise<boolean> {
  const next = addMonths(plan.nextBillOn, plan.everyMonths);
  const stillActive = !plan.endsOn || next <= plan.endsOn;
  const [claimed] = await db
    .update(servicePlans)
    .set({ nextBillOn: next, active: stillActive })
    .where(
      and(eq(servicePlans.id, plan.id), eq(servicePlans.nextBillOn, plan.nextBillOn), eq(servicePlans.active, true)),
    )
    .returning({ id: servicePlans.id });
  if (!claimed) return false;
  const invoice = await createInvoice(plan.businessId, plan.clientId, null, {
    kind: "plan",
    planId: plan.id,
  });
  await db.insert(invoiceLines).values({
    invoiceId: invoice.id,
    description: plan.name,
    quantity: 1,
    unitCents: plan.amountCents,
    taxable: plan.taxable,
  });
  await refreshTotals(invoice.id);
  if (!holdInvoices) await sendInvoice(invoice.id);
  return true;
}

export async function runDaily(now: Date = new Date()): Promise<DailyResult> {
  const result: DailyResult = {
    plansBilled: 0,
    lateFees: 0,
    reminders: 0,
    stopsAdded: 0,
    errors: [],
  };
  const all = await db.select().from(businesses);
  for (const biz of all) {
    const today = todayIn(biz.timezone, now);
    const before = { ...result };

    const due = await db
      .select()
      .from(servicePlans)
      .where(
        and(eq(servicePlans.businessId, biz.id), eq(servicePlans.active, true), lte(servicePlans.nextBillOn, today)),
      );
    for (const plan of due) {
      if (plan.endsOn && plan.nextBillOn > plan.endsOn) {
        await db.update(servicePlans).set({ active: false }).where(eq(servicePlans.id, plan.id));
        continue;
      }
      try {
        if (await billPlan(plan, biz.holdInvoices)) result.plansBilled++;
      } catch (e) {
        result.errors.push(`Plan ${plan.id}: ${(e as Error).message}`);
      }
    }

    if (biz.lateFeeAfterDays > 0 || biz.reminderEveryDays > 0) {
      const open = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.businessId, biz.id), eq(invoices.status, "sent")));
      for (const inv of open) {
        try {
          if (lateFeeDue(inv, biz.lateFeeAfterDays, now) && (await applyLateFee(inv.id))) result.lateFees++;
          if (reminderDue(inv, biz.reminderEveryDays, now) && (await sendReminder(inv.id)).sent) result.reminders++;
        } catch (e) {
          result.errors.push(`Invoice ${inv.id}: ${(e as Error).message}`);
        }
      }
    }

    // Tomorrow's repeating jobs go on routes tonight, so the owner can look them over.
    try {
      result.stopsAdded += (await fillDay(biz.id, addDays(today, 1))).added;
    } catch (e) {
      result.errors.push(`Routes for ${biz.id}: ${(e as Error).message}`);
    }

    const plans = result.plansBilled - before.plansBilled;
    const fees = result.lateFees - before.lateFees;
    const reminders = result.reminders - before.reminders;
    const bits = [
      plans && `${plans} plan invoice${plans === 1 ? "" : "s"}`,
      fees && `${fees} late fee${fees === 1 ? "" : "s"}`,
      reminders && `${reminders} reminder${reminders === 1 ? "" : "s"}`,
      result.stopsAdded - before.stopsAdded && `${result.stopsAdded - before.stopsAdded} stops added to tomorrow's routes`,
    ].filter(Boolean);
    if (bits.length) {
      await db.insert(syncLog).values({
        businessId: biz.id,
        kind: "daily",
        ok: true,
        message: `Daily run: ${bits.join(", ")}.`,
      });
    }
  }
  return result;
}
