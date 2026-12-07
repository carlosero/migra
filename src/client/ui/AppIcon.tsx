/** The app's icon (a suitcase with a check), as in public/favicon.svg. */
export function AppIcon({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="15" fill="var(--accent)" />
      <path
        d="M25 22.5V19a3.5 3.5 0 0 1 3.5-3.5h7A3.5 3.5 0 0 1 39 19v3.5"
        fill="none"
        stroke="var(--bg)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <rect x="13" y="22" width="38" height="28" rx="5.5" fill="var(--bg)" />
      <path
        d="m25 36.5 4.5 4.5 9.5-10"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
