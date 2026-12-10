// Rail icons, drawn on the same 16px grid and stroke as @baseworks/ui's own.

const props = {
  width: 18,
  height: 18,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export const ICONS = {
  desk: (
    <svg {...props}>
      <path d="M3 11.5h10M3.5 9l9-.6M4 6.3l8.4.5" />
      <rect x="2" y="12" width="12" height="2" rx=".6" />
    </svg>
  ),
  list: (
    <svg {...props}>
      <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
      <circle cx="2.8" cy="4" r=".6" />
      <circle cx="2.8" cy="8" r=".6" />
      <circle cx="2.8" cy="12" r=".6" />
    </svg>
  ),
  customers: (
    <svg {...props}>
      <circle cx="6" cy="5.5" r="2.3" />
      <path d="M1.8 13.5c.5-2.4 2.2-3.8 4.2-3.8s3.7 1.4 4.2 3.8" />
      <path d="M10.6 3.6a2.1 2.1 0 0 1 0 3.9M11.8 9.9c1.3.5 2.2 1.7 2.5 3.6" />
    </svg>
  ),
};
