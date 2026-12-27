// A route drawn like a transit line: one dot per stop. Filled dots are done,
// the amber dot is where the crew is now, red rings couldn't be finished.
// Screen readers get the same thing as a numbered list.

const SPOKEN: Record<string, string> = {
  waiting: "not started",
  on_site: "crew is here now",
  done: "done",
  not_done: "couldn't finish",
};

export default function RouteLine({
  stops,
  compact = false,
  label,
}: {
  stops: { status: string; name?: string }[];
  compact?: boolean;
  label: string;
}) {
  if (stops.length === 0) return null;
  return (
    <ol className={`routeline ${compact ? "compact" : ""}`} aria-label={label}>
      {stops.map((s, i) => (
        <li key={i} className={s.status} title={`${i + 1}. ${s.name ?? ""} (${SPOKEN[s.status]})`}>
          <span className="dot" />
          <span className="sr-only">
            Stop {i + 1}
            {s.name ? `, ${s.name}` : ""}: {SPOKEN[s.status]}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function RouteKey() {
  return (
    <div className="route-key" aria-hidden="true">
      <span className="k-done">Done</span>
      <span className="k-here">Crew is here</span>
      <span>Not started</span>
      <span className="k-miss">Couldn&apos;t finish</span>
    </div>
  );
}
