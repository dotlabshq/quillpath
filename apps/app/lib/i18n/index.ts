// A small message catalogue with a typed t(). No dependency: two locales, flat
// keys, `{param}` interpolation. Parameters are inferred from the English text,
// so a missing or misspelt parameter is a type error.

import { en } from "./en";
import { tr } from "./tr";

export type Locale = "en" | "tr";
export const LOCALES: { id: Locale; label: string }[] = [
  { id: "en", label: "English" },
  { id: "tr", label: "Türkçe" },
];
export const DEFAULT_LOCALE: Locale = "en";

export type MessageKey = keyof typeof en;

type ParamNames<S extends string> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | ParamNames<Rest>
  : never;
export type MessageParams<K extends MessageKey> = ParamNames<(typeof en)[K]>;

export type TArgs<K extends MessageKey> = [MessageParams<K>] extends [never]
  ? []
  : [params: Record<MessageParams<K>, string | number>];

export type Translate = <K extends MessageKey>(key: K, ...args: TArgs<K>) => string;

const CATALOGUES: Record<Locale, Record<MessageKey, string>> = { en, tr };

export function isLocale(v: unknown): v is Locale {
  return v === "en" || v === "tr";
}

export function translator(locale: Locale): Translate {
  const messages = CATALOGUES[locale];
  return (key, ...args) => {
    const text = messages[key] ?? en[key];
    const params = args[0] as Record<string, string | number> | undefined;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (m, name: string) =>
      name in params ? String(params[name]) : m,
    );
  };
}

/** Placeholder names in a message, for the catalogue test. */
export function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "").sort();
}

export const catalogues = CATALOGUES;

// ---- formatting at the edge (timestamps are UTC in storage) -----------------

export function formatMoney(
  locale: Locale,
  value: { minor: number; currency: string } | undefined,
): string {
  if (!value) return "";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: value.currency,
    maximumFractionDigits: 0,
  }).format(value.minor / 100);
}

export function formatDay(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(iso));
}

export function daysAgo(t: Translate, days: number): string {
  if (!Number.isFinite(days)) return t("ago.never");
  if (days === 0) return t("ago.today");
  if (days === 1) return t("ago.yesterday");
  return t("ago.days", { n: days });
}

/** "3 hours ago", "yesterday", "in 2 days": the nearest whole unit, in the locale's words. */
export function relativeTime(locale: Locale, iso: string, now: Date = new Date()): string {
  const seconds = Math.round((new Date(iso).getTime() - now.getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const abs = Math.abs(seconds);
  if (abs < 60) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), "day");
  if (abs < 86400 * 365) return rtf.format(Math.round(seconds / (86400 * 30)), "month");
  return rtf.format(Math.round(seconds / (86400 * 365)), "year");
}
