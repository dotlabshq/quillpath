// The design's fonts, self-hosted: next/font downloads them at build time and serves them from
// this origin, so no visitor's browser asks Google (GDPR; the privacy request of 2026-11-18).
// @baseworks/ui's tokens name the families; the <html> element overrides them with these.

import type { CSSProperties } from "react";
import { IBM_Plex_Mono, Instrument_Sans, Instrument_Serif } from "next/font/google";

const sans = Instrument_Sans({
  subsets: ["latin", "latin-ext"],
  style: ["normal", "italic"],
  display: "swap",
});
const serif = Instrument_Serif({
  subsets: ["latin", "latin-ext"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
});
const mono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500"],
  display: "swap",
});

/** On <html style>: the tokens' font stacks, led by the self-hosted families. */
export const fontVars = {
  "--sans": `${sans.style.fontFamily}, system-ui, -apple-system, 'Segoe UI', sans-serif`,
  "--display": `${serif.style.fontFamily}, Georgia, 'Times New Roman', serif`,
  "--mono": `${mono.style.fontFamily}, ui-monospace, 'SF Mono', Menlo, monospace`,
} as CSSProperties;
