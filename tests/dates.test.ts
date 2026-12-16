import { describe, expect, it } from "vitest";
import { atLocal, hhmmIn, hoursLabel, weekStart } from "@/lib/dates";

describe("atLocal", () => {
  it("turns a New York winter time into UTC", () => {
    expect(atLocal("2026-12-15", "07:30", "America/New_York")?.toISOString()).toBe("2026-12-15T12:30:00.000Z");
  });
  it("handles summer time", () => {
    expect(atLocal("2026-07-01", "07:30", "America/New_York")?.toISOString()).toBe("2026-07-01T11:30:00.000Z");
  });
  it("handles the morning after clocks spring forward", () => {
    expect(atLocal("2026-03-08", "09:00", "America/New_York")?.toISOString()).toBe("2026-03-08T13:00:00.000Z");
  });
  it("rejects bad input", () => {
    expect(atLocal("2026-12-15", "25:00", "America/New_York")).toBeNull();
    expect(atLocal("nope", "07:00", "America/New_York")).toBeNull();
  });
  it("round trips with hhmmIn", () => {
    const at = atLocal("2026-12-15", "16:05", "America/Chicago")!;
    expect(hhmmIn("America/Chicago", at)).toBe("16:05");
  });
});

describe("weekStart and hoursLabel", () => {
  it("finds Monday", () => {
    expect(weekStart("2026-12-16")).toBe("2026-12-14");
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
    expect(weekStart("2026-12-20")).toBe("2026-12-14");
  });
  it("formats hours", () => {
    expect(hoursLabel(485)).toBe("8h 05m");
  });
});
