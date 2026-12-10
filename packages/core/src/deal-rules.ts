// Deal rules. Pure functions: the mock adapter uses them today, the service
// layer (B3) uses them against the database. Keep them free of I/O.

import type { ActorType, Ball, Deal, FieldMeta, Stage } from "./types.js";

/** A change to a deal's own fields. `null` clears an optional field. */
export interface DealPatch {
  title?: string;
  stage?: Stage;
  ball?: Ball | null;
  ownerId?: string | null;
  nextStep?: string | null;
  value?: { minor: number; currency: string } | null;
  lastContactAt?: string | null;
}

export type DealField = keyof DealPatch;

export interface DealChange {
  deal: Deal;
  /** Fields the patch actually changed. Consequences (waitingSince, a ball cleared by "lost") are not listed. */
  changed: DealField[];
}

const DEAL_FIELDS: readonly DealField[] = [
  "title",
  "stage",
  "ball",
  "ownerId",
  "nextStep",
  "value",
  "lastContactAt",
];

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function setField<K extends DealField>(deal: Deal, key: K, value: DealPatch[K]): void {
  const target = deal as unknown as Record<string, unknown>;
  if (value === null || value === undefined) delete target[key];
  else target[key] = value;
}

/**
 * Applies a patch and its consequences:
 *
 * - a ball change resets `waitingSince`; handing the ball to the client records a contact now;
 * - marking a deal lost takes it off the desk (ball null); reopening a lost deal puts it in Mine;
 * - owner and ball are independent: assigning never touches the ball or the waiting time.
 */
export function applyDealPatch(deal: Deal, patch: DealPatch, now: Date): DealChange {
  const next: Deal = { ...deal };
  const changed: DealField[] = [];
  for (const key of DEAL_FIELDS) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (key === "ball" ? (value ?? null) === deal.ball : same(value, deal[key])) continue;
    if (key === "ball") next.ball = (value as Ball | null | undefined) ?? null;
    else setField(next, key, value);
    changed.push(key);
  }

  const iso = now.toISOString();
  if (changed.includes("ball")) {
    // A write that says when the contact was (a mail) starts the wait then, not now.
    next.waitingSince = patch.lastContactAt ?? iso;
    // Handing the ball over is a contact now, unless the write says when it was (a mail).
    if (next.ball === "theirs" && !patch.lastContactAt) next.lastContactAt = iso;
  }
  if (changed.includes("stage")) {
    if (next.stage === "lost" && next.ball !== null) {
      next.ball = null;
      next.waitingSince = iso;
    } else if (next.stage !== "lost" && next.ball === null) {
      next.ball = "mine";
      next.waitingSince = iso;
    }
  }
  return { deal: next, changed };
}

/** The `source` a write by this actor records in field meta. */
export function metaSource(actorType: ActorType): FieldMeta["source"] {
  return actorType === "api_key" ? "api" : actorType;
}

/**
 * Invariant 2: a field set by a person, the API or MCP is locked against AI overwrite.
 * Returns the field meta to store for the fields a write changed; a system write locks nothing.
 */
export function lockOnHumanEdit(
  entityId: string,
  fields: readonly string[],
  actorType: ActorType,
): FieldMeta[] {
  if (actorType === "system") return [];
  const source = metaSource(actorType);
  return fields.map((field) => ({ entityId, field, source, locked: true }));
}

/** Splits a system patch into what it may write and the locked fields it must skip. */
export function filterSystemPatch<P extends object>(
  patch: P,
  metaFor: (field: string) => FieldMeta | undefined,
): { allowed: Partial<P>; skipped: string[] } {
  const allowed: Partial<P> = {};
  const skipped: string[] = [];
  for (const key of Object.keys(patch) as (keyof P & string)[]) {
    if (metaFor(key)?.locked) skipped.push(key);
    else allowed[key] = patch[key];
  }
  return { allowed, skipped };
}

/** Monday 00:00 UTC of the week `now` falls in. The Done pile empties then. */
export function startOfWeek(now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - sinceMonday);
  return d;
}

/** Which desk pile a deal sits in, or null when it is not on the desk. */
export function deskPile(deal: Deal, now: Date): Ball | null {
  if (deal.archivedAt || deal.ball === null) return null;
  if (deal.ball === "done" && new Date(deal.waitingSince) < startOfWeek(now)) return null;
  return deal.ball;
}

/** Longest-waiting first. */
export function byWaiting(a: Pick<Deal, "waitingSince">, b: Pick<Deal, "waitingSince">): number {
  return a.waitingSince.localeCompare(b.waitingSince);
}
