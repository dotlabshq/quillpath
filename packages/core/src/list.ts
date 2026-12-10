// Deal list ordering and cursors. The SQL store (packages/db) builds the same
// sort tuple in SQL; the in-memory store compares it in JavaScript. A shared
// test suite runs both, so a change here that the SQL does not mirror fails.
//
// Every order is (primary, secondary, id), all in the requested direction, so a
// page boundary is a single tuple: keyset pagination, stable under inserts.

import { ServiceError } from "./errors.js";
import { normalise } from "./text.js";
import type { Stage } from "./types.js";
import type { DealSortKey, DealSummary } from "./views.js";

export const STAGES: readonly Stage[] = ["new", "talking", "proposal", "won", "lost"];

/** Larger than any timestamp or amount we store; stands in for "missing". */
export const BIG = Number.MAX_SAFE_INTEGER;

export type SortValue = string | number;
export type SortTuple = [SortValue, SortValue, string];

export function stageRank(stage: Stage): number {
  return STAGES.indexOf(stage);
}

const ms = (iso: string | undefined) => (iso ? Date.parse(iso) : 0);

/**
 * - title, nextStep: normalised text; empty next steps first when ascending;
 * - stage: pipeline order;
 * - lastContact: ascending is most recent first; never contacted goes last;
 * - value: deals without a value go last in both directions.
 *
 * Ties: stage order (or, when sorting by stage, most recent contact), then id.
 */
export function sortTuple(deal: DealSummary, key: DealSortKey, dir: "asc" | "desc"): SortTuple {
  const recency = BIG - ms(deal.lastContactAt);
  const rank = stageRank(deal.stage);
  switch (key) {
    case "title":
      return [normalise(deal.title), rank, deal.id];
    case "nextStep":
      return [normalise(deal.nextStep), rank, deal.id];
    case "lastContact":
      return [recency, rank, deal.id];
    case "value":
      return [deal.value?.minor ?? (dir === "asc" ? BIG : -BIG), rank, deal.id];
    case "stage":
      return [rank, recency, deal.id];
  }
}

function cmpValue(a: SortValue, b: SortValue): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Ascending comparison of two tuples; callers flip it for "desc". */
export function compareTuples(a: SortTuple, b: SortTuple): number {
  return cmpValue(a[0], b[0]) || cmpValue(a[1], b[1]) || cmpValue(a[2], b[2]);
}

interface CursorBody {
  s: DealSortKey;
  d: "asc" | "desc";
  /** "a": rows after `t`; "b": rows before `t`. */
  w: "a" | "b";
  t: SortTuple;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): string {
  const bin = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeCursor(body: CursorBody): string {
  return toBase64Url(JSON.stringify(body));
}

/** Parses a cursor made by `encodeCursor` for the same sort; anything else is `invalid`. */
export function decodeCursor(
  cursor: string,
  sort: DealSortKey,
  dir: "asc" | "desc",
): { after?: SortTuple; before?: SortTuple } {
  const bad = () => new ServiceError("invalid", "Bad cursor");
  let body: unknown;
  try {
    body = JSON.parse(fromBase64Url(cursor));
  } catch {
    throw bad();
  }
  if (!body || typeof body !== "object") throw bad();
  const { s, d, w, t } = body as Partial<CursorBody>;
  if (s !== sort || d !== dir || (w !== "a" && w !== "b")) throw bad();
  if (
    !Array.isArray(t) ||
    t.length !== 3 ||
    !t.slice(0, 2).every((v) => typeof v === "string" || typeof v === "number") ||
    typeof t[2] !== "string"
  )
    throw bad();
  return w === "a" ? { after: t } : { before: t };
}
