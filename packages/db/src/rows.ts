// Mapping between domain shapes (ISO strings, optional fields) and rows
// (integer ms, nulls, normalised keys). Pure.

import {
  normalise,
  type Company,
  type Deal,
  type DomainEvent,
  type FieldMeta,
  type Interaction,
  type Person,
  type Suggestion,
} from "@quillpath/core";
import type * as s from "./schema.ts";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];

export const toMs = (iso: string): number => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`Not a timestamp: ${iso}`);
  return t;
};
export const toMsOrNull = (iso: string | undefined): number | null => (iso ? toMs(iso) : null);
export const toIso = (ms: number): string => new Date(ms).toISOString();

/** Copies the non-null entries, so optional domain fields stay absent rather than null. */
function defined<T extends object>(values: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) if (v !== null && v !== undefined) out[k] = v;
  return out as T;
}

const optIso = (ms: number | null) => (ms === null ? undefined : toIso(ms));

export function companyRow(orgId: string, c: Company, now: number): Row<typeof s.companies> {
  return {
    orgId,
    id: c.id,
    name: c.name,
    nameKey: normalise(c.name),
    domain: c.domain ?? null,
    website: c.website ?? null,
    taxId: c.taxId ?? null,
    country: c.country ?? null,
    address: c.address ?? null,
    archivedAt: toMsOrNull(c.archivedAt),
    createdAt: now,
    updatedAt: now,
  };
}

export function companyFrom(r: Row<typeof s.companies>): Company {
  return defined<Company>({
    id: r.id,
    name: r.name,
    domain: r.domain,
    website: r.website,
    taxId: r.taxId,
    country: r.country,
    address: r.address,
    archivedAt: optIso(r.archivedAt),
  });
}

export function personRow(orgId: string, p: Person, now: number): Row<typeof s.people> {
  return {
    orgId,
    id: p.id,
    companyId: p.companyId ?? null,
    name: p.name,
    nameKey: normalise(p.name),
    email: p.email ?? null,
    emailKey: p.email ? p.email.trim().toLowerCase() : null,
    phone: p.phone ?? null,
    role: p.role ?? null,
    archivedAt: toMsOrNull(p.archivedAt),
    createdAt: now,
    updatedAt: now,
  };
}

export function personFrom(r: Row<typeof s.people>): Person {
  return defined<Person>({
    id: r.id,
    companyId: r.companyId,
    name: r.name,
    email: r.email,
    phone: r.phone,
    role: r.role,
    archivedAt: optIso(r.archivedAt),
  });
}

export function dealRow(orgId: string, d: Deal, now: number): Row<typeof s.deals> {
  return {
    orgId,
    id: d.id,
    title: d.title,
    titleKey: normalise(d.title),
    companyId: d.companyId ?? null,
    primaryPersonId: d.primaryPersonId ?? null,
    companyRef: d.companyRef ?? null,
    personRef: d.personRef ?? null,
    ownerId: d.ownerId ?? null,
    stage: d.stage,
    ball: d.ball,
    nextStep: d.nextStep ?? null,
    nextStepKey: d.nextStep ? normalise(d.nextStep) : null,
    valueMinor: d.value?.minor ?? null,
    currency: d.value?.currency ?? null,
    source: d.source ?? null,
    waitingSince: toMs(d.waitingSince),
    lastContactAt: toMsOrNull(d.lastContactAt),
    archivedAt: toMsOrNull(d.archivedAt),
    createdAt: toMs(d.createdAt),
    updatedAt: now,
  };
}

export function dealFrom(r: Row<typeof s.deals>): Deal {
  const deal = defined<Deal>({
    id: r.id,
    title: r.title,
    companyId: r.companyId,
    primaryPersonId: r.primaryPersonId,
    companyRef: r.companyRef,
    personRef: r.personRef,
    ownerId: r.ownerId,
    stage: r.stage,
    nextStep: r.nextStep,
    value:
      r.valueMinor !== null && r.currency !== null
        ? { minor: r.valueMinor, currency: r.currency }
        : undefined,
    source: r.source,
    waitingSince: toIso(r.waitingSince),
    lastContactAt: optIso(r.lastContactAt),
    createdAt: toIso(r.createdAt),
    archivedAt: optIso(r.archivedAt),
  });
  // `ball` is required on Deal: null for a lost deal, not absent.
  return { ...deal, ball: (r.ball as Deal["ball"]) ?? null };
}

export function interactionRow(
  orgId: string,
  i: Interaction,
  now: number,
): Row<typeof s.interactions> {
  return {
    orgId,
    id: i.id,
    dealId: i.dealId ?? null,
    userId: null,
    type: i.type,
    direction: i.direction ?? null,
    occurredAt: toMs(i.occurredAt),
    durationMin: i.durationMin ?? null,
    summary: i.summary,
    sourceRef: i.sourceRef ?? null,
    shared: i.shared,
    createdAt: now,
  };
}

export function interactionFrom(r: Row<typeof s.interactions>): Interaction {
  return defined<Interaction>({
    id: r.id,
    dealId: r.dealId,
    type: r.type,
    direction: r.direction,
    occurredAt: toIso(r.occurredAt),
    durationMin: r.durationMin,
    summary: r.summary,
    sourceRef: r.sourceRef,
    shared: r.shared,
  });
}

export function suggestionRow(orgId: string, x: Suggestion): Row<typeof s.suggestions> {
  return {
    orgId,
    id: x.id,
    dealId: x.dealId ?? null,
    userId: x.userId,
    raisedBy: x.raisedBy ?? null,
    type: x.type,
    payload: JSON.stringify(x.payload),
    evidence: JSON.stringify(x.evidence),
    confidence: x.confidence,
    status: x.status,
    edited: x.edited,
    createdAt: toMs(x.createdAt),
    actedAt: toMsOrNull(x.actedAt),
  };
}

export function suggestionFrom(r: Row<typeof s.suggestions>): Suggestion {
  return defined<Suggestion>({
    id: r.id,
    dealId: r.dealId,
    userId: r.userId,
    raisedBy: r.raisedBy,
    type: r.type,
    payload: JSON.parse(r.payload),
    evidence: JSON.parse(r.evidence),
    confidence: r.confidence,
    status: r.status,
    edited: r.edited,
    createdAt: toIso(r.createdAt),
    actedAt: optIso(r.actedAt),
  });
}

export function fieldMetaRow(orgId: string, m: FieldMeta, now: number): Row<typeof s.fieldMeta> {
  return {
    orgId,
    entityId: m.entityId,
    field: m.field,
    source: m.source,
    confidence: m.confidence ?? null,
    sourceRef: m.sourceRef ?? null,
    reason: m.reason ?? null,
    locked: m.locked,
    updatedAt: now,
  };
}

export function fieldMetaFrom(r: Row<typeof s.fieldMeta>): FieldMeta {
  return defined<FieldMeta>({
    entityId: r.entityId,
    field: r.field,
    source: r.source,
    confidence: r.confidence,
    sourceRef: r.sourceRef,
    reason: r.reason,
    locked: r.locked,
  });
}

export function eventFrom(r: Row<typeof s.events>): DomainEvent {
  const e: DomainEvent = {
    id: r.id,
    seq: r.seq,
    actorId: r.actor,
    actorType: r.actorType as DomainEvent["actorType"],
    entityType: r.entityType as DomainEvent["entityType"],
    entityId: r.entityId,
    action: r.action,
    before: r.before === null ? null : JSON.parse(r.before),
    after: r.after === null ? null : JSON.parse(r.after),
    commandId: r.commandId,
    createdAt: toIso(r.createdAt),
  };
  if (r.undoneBy) e.undoneBy = r.undoneBy;
  return e;
}
