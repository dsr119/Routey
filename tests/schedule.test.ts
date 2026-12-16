import { describe, expect, it } from "vitest";
import { fallsOn, parseTags, scheduleLabel } from "../lib/schedule-rules";

const base = { weekday: null, startsOn: null, endsOn: null, days: 1, active: true };

describe("fallsOn", () => {
  it("puts weekly jobs on their weekday", () => {
    const job = { ...base, frequency: "weekly", weekday: 2 }; // Tuesday
    expect(fallsOn(job, "2026-12-15")).toBe(true);
    expect(fallsOn(job, "2026-12-16")).toBe(false);
  });
  it("skips every other week for biweekly jobs", () => {
    const job = { ...base, frequency: "biweekly", weekday: 2, startsOn: "2026-12-01" };
    expect(fallsOn(job, "2026-12-01")).toBe(true);
    expect(fallsOn(job, "2026-12-08")).toBe(false);
    expect(fallsOn(job, "2026-12-15")).toBe(true);
    expect(fallsOn(job, "2026-11-24")).toBe(false); // before it starts
  });
  it("runs multi-day jobs on each of their days", () => {
    const job = { ...base, frequency: "one_time", startsOn: "2026-12-14", days: 3 };
    expect(["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"].map((d) => fallsOn(job, d))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });
  it("respects end dates, inactive jobs and storm jobs", () => {
    expect(fallsOn({ ...base, frequency: "weekly", weekday: 2, endsOn: "2026-12-10" }, "2026-12-15")).toBe(false);
    expect(fallsOn({ ...base, frequency: "weekly", weekday: 2, active: false }, "2026-12-15")).toBe(false);
    expect(fallsOn({ ...base, frequency: "per_storm" }, "2026-12-15")).toBe(false);
  });
});

describe("tags and labels", () => {
  it("cleans tags", () => {
    expect(parseTags("Salt, HOA , salt,, ")).toEqual(["hoa", "salt"]);
  });
  it("describes schedules", () => {
    expect(scheduleLabel({ ...base, frequency: "biweekly", weekday: 1, crewName: "Crew A" })).toBe(
      "Every other Monday with Crew A",
    );
    expect(scheduleLabel({ ...base, frequency: "one_time", startsOn: "2026-12-14", days: 2 })).toBe("2 days from Dec 14");
  });
});
