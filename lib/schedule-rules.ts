// Which jobs belong on which day. Pure, so it can be tested without a database.

export type Schedulable = {
  frequency: string;
  weekday: number | null;
  startsOn: string | null;
  endsOn: string | null;
  days: number;
  active: boolean;
};

export function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

export function fallsOn(job: Schedulable, day: string): boolean {
  if (!job.active) return false;
  if (job.startsOn && day < job.startsOn) return false;
  if (job.endsOn && day > job.endsOn) return false;
  if (job.frequency === "weekly") return job.weekday !== null && weekdayOf(day) === job.weekday;
  if (job.frequency === "biweekly") {
    if (job.weekday === null || weekdayOf(day) !== job.weekday) return false;
    // Every other week, counted from the week the job starts.
    if (!job.startsOn) return true;
    return Math.floor(daysBetween(job.startsOn, day) / 7) % 2 === 0;
  }
  if (job.frequency === "one_time") {
    if (!job.startsOn) return false;
    const n = daysBetween(job.startsOn, day);
    return n >= 0 && n < Math.max(1, job.days);
  }
  return false; // per_storm jobs go out with a storm run.
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function scheduleLabel(job: Schedulable & { crewName?: string | null }): string {
  const crew = job.crewName ? ` with ${job.crewName}` : "";
  if (job.frequency === "weekly" && job.weekday !== null) return `Every ${WEEKDAYS[job.weekday]}${crew}`;
  if (job.frequency === "biweekly" && job.weekday !== null) return `Every other ${WEEKDAYS[job.weekday]}${crew}`;
  if (job.frequency === "one_time" && job.startsOn) {
    const d = new Date(`${job.startsOn}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    return job.days > 1 ? `${job.days} days from ${d}${crew}` : `${d}${crew}`;
  }
  if (job.frequency === "per_storm") return `Each storm${crew}`;
  return "Not scheduled";
}

// "Salt, HOA , salt" -> ["hoa", "salt"]
export function parseTags(input: string): string[] {
  return [...new Set(input.split(",").map((t) => t.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean))]
    .map((t) => t.slice(0, 30))
    .slice(0, 12)
    .sort();
}
