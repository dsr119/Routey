// Dates for routes are plain YYYY-MM-DD strings in the business's time zone.

export function todayIn(timezone: string, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function isDay(value: string | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function timeIn(timezone: string, at: Date): string {
  return at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone });
}

export function minutesBetween(from: Date, to: Date): number {
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
}

export function shortDateIn(timezone: string, at: Date): string {
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: timezone });
}

// Minutes the time zone is ahead of UTC at a moment (New York in winter: -300).
function offsetMinutes(timezone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((local - at.getTime()) / 60_000);
}

// The moment a wall-clock time happens in a time zone, e.g. "2026-12-15",
// "07:30" in New York. Used when the owner types times on a timesheet.
export function atLocal(day: string, hhmm: string, timezone: string): Date | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!isDay(day) || !m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const guess = Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
    Number(m[1]),
    Number(m[2]),
  );
  // Twice, so a time near a daylight saving switch lands on the right offset.
  let at = guess - offsetMinutes(timezone, new Date(guess)) * 60_000;
  at = guess - offsetMinutes(timezone, new Date(at)) * 60_000;
  return new Date(at);
}

// "07:30" for a moment in a time zone, for filling time inputs.
export function hhmmIn(timezone: string, at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

// Monday of the week a day falls in.
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return addDays(day, -back);
}

export function hoursLabel(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
