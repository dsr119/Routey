// The Routey mark: three stops on a line.
export function RouteMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 18 L12 12 L20 6" stroke="currentColor" strokeWidth="2.5" fill="none" />
      <circle cx="4" cy="18" r="3" fill="currentColor" />
      <circle cx="12" cy="12" r="3" fill="#fff" stroke="currentColor" strokeWidth="2" />
      <circle cx="20" cy="6" r="3.5" fill="#f0a500" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}
