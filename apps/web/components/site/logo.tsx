/** The mark: three sheets on a pile, the top one tilted. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="site-logo">
      <rect x="3" y="15" width="18" height="5" rx="1.4" fill="currentColor" opacity=".35" />
      <rect x="4" y="9.5" width="16" height="5" rx="1.4" fill="currentColor" opacity=".6" />
      <rect
        x="5"
        y="3.5"
        width="15"
        height="5"
        rx="1.4"
        fill="var(--accent)"
        transform="rotate(-6 12 6)"
      />
    </svg>
  );
}
