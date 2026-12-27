// Billing rules kept free of database code so they are easy to test.

const DAY = 86_400_000;

// Card convenience fee, rounded to the cent. Rate in thousandths of a percent.
export function convenienceFee(totalCents: number, milli: number): number {
  if (milli <= 0 || totalCents <= 0) return 0;
  return Math.round((totalCents * milli) / 100_000);
}

// A late fee is a flat amount, a percent of the invoice, or both.
export function lateFee(totalCents: number, flatCents: number, milli: number): number {
  return Math.max(0, flatCents) + (milli > 0 ? Math.round((totalCents * milli) / 100_000) : 0);
}

type Overdue = { status: string; dueAt: Date | null };

export function daysPastDue(inv: Overdue, now: Date): number {
  if (inv.status !== "sent" || !inv.dueAt) return 0;
  return Math.max(0, Math.floor((now.getTime() - inv.dueAt.getTime()) / DAY));
}

export function lateFeeDue(
  inv: Overdue & { lateFeeAppliedAt: Date | null; kind: string },
  afterDays: number,
  now: Date,
): boolean {
  if (afterDays <= 0 || inv.lateFeeAppliedAt || inv.kind === "deposit") return false;
  return daysPastDue(inv, now) >= afterDays;
}

// Automatic reminders go out every N days while an invoice is overdue,
// counting from the due date for the first one.
export function reminderDue(inv: Overdue & { lastReminderAt: Date | null }, everyDays: number, now: Date): boolean {
  if (everyDays <= 0 || daysPastDue(inv, now) < 1) return false;
  if (!inv.lastReminderAt) return true;
  return now.getTime() - inv.lastReminderAt.getTime() >= everyDays * DAY;
}

// The next billing day for a plan, keeping the day of the month where it can
// (Jan 31 + 1 month = Feb 28, then Mar 28).
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

// A deposit typed as dollars or as a percent of the estimate total.
export function depositFrom(input: string, totalCents: number): number | null {
  const s = input.trim();
  if (!s) return 0;
  const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(s);
  if (pct) {
    const p = Number(pct[1]);
    return p > 100 ? null : Math.round((totalCents * p) / 100);
  }
  const n = Number(s.replace(/[$,]/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}
