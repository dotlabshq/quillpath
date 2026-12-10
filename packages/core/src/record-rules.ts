// Rules for company and person edits, and the event names of deal edits. Pure;
// moved here from the web mock so the services and the mock share them.

import { ServiceError } from "./errors.js";
import type { DealPatch } from "./deal-rules.js";
import type { Company, Person } from "./types.js";

export type RecordPatch = Partial<Record<string, string | null | undefined>>;

/**
 * Applies a patch of optional text fields. Values are trimmed; an empty string
 * or null clears the field; `name` cannot be cleared. Returns the fields that
 * actually changed.
 */
export function applyRecordPatch<T extends Company | Person>(
  current: T,
  patch: RecordPatch,
): { row: T; changed: string[] } {
  const row = { ...current } as unknown as Record<string, unknown>;
  const changed: string[] = [];
  for (const [key, raw] of Object.entries(patch)) {
    if (raw === undefined || key === "id" || key === "companyId") continue;
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (key === "name" && !value) throw new ServiceError("invalid", "A name cannot be empty");
    if ((row[key] ?? null) === (value || null)) continue;
    if (value) row[key] = value;
    else delete row[key];
    changed.push(key);
  }
  return { row: row as unknown as T, changed };
}

/**
 * The event action a deal edit is recorded as: the specific one when the edit changes only
 * that field, else `deal.updated` (its before and after say which fields changed).
 */
export function dealPatchAction(patch: DealPatch): string {
  const keys = Object.entries(patch)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
  if (keys.length !== 1) return "deal.updated";
  if (keys[0] === "stage") return "deal.stage_changed";
  if (keys[0] === "ball") return "deal.ball_changed";
  if (keys[0] === "ownerId") return "deal.assigned";
  return "deal.updated";
}
