import { describe, expect, it } from "vitest";
import { addMonths, convenienceFee, daysPastDue, depositFrom, lateFee, lateFeeDue, reminderDue } from "@/lib/billing";

const now = new Date("2026-12-16T15:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe("fees", () => {
  it("convenience fee", () => {
    expect(convenienceFee(10_000, 3000)).toBe(300);
    expect(convenienceFee(4_280, 2900)).toBe(124);
    expect(convenienceFee(10_000, 0)).toBe(0);
  });
  it("late fee flat plus percent", () => {
    expect(lateFee(20_000, 1_500, 0)).toBe(1_500);
    expect(lateFee(20_000, 0, 1500)).toBe(300);
    expect(lateFee(20_000, 1_000, 1500)).toBe(1_300);
  });
});

describe("overdue rules", () => {
  const inv = { status: "sent", dueAt: daysAgo(10), lateFeeAppliedAt: null, lastReminderAt: null, kind: "service" };
  it("counts days past due", () => {
    expect(daysPastDue(inv, now)).toBe(10);
    expect(daysPastDue({ ...inv, status: "paid" }, now)).toBe(0);
  });
  it("adds a late fee once", () => {
    expect(lateFeeDue(inv, 7, now)).toBe(true);
    expect(lateFeeDue(inv, 14, now)).toBe(false);
    expect(lateFeeDue({ ...inv, lateFeeAppliedAt: now }, 7, now)).toBe(false);
    expect(lateFeeDue(inv, 0, now)).toBe(false);
    expect(lateFeeDue({ ...inv, kind: "deposit" }, 7, now)).toBe(false);
  });
  it("reminds every N days", () => {
    expect(reminderDue(inv, 7, now)).toBe(true);
    expect(reminderDue({ ...inv, lastReminderAt: daysAgo(3) }, 7, now)).toBe(false);
    expect(reminderDue({ ...inv, lastReminderAt: daysAgo(7) }, 7, now)).toBe(true);
    expect(reminderDue({ ...inv, dueAt: now }, 7, now)).toBe(false);
    expect(reminderDue(inv, 0, now)).toBe(false);
  });
});

describe("plans and deposits", () => {
  it("adds months keeping the day", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });
  it("reads deposits", () => {
    expect(depositFrom("25%", 80_000)).toBe(20_000);
    expect(depositFrom("$150", 80_000)).toBe(15_000);
    expect(depositFrom("", 80_000)).toBe(0);
    expect(depositFrom("120%", 80_000)).toBeNull();
    expect(depositFrom("abc", 80_000)).toBeNull();
  });
});
