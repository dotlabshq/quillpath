// An in-memory OrgStore: the web mock runs the real services on it, and unit
// tests use it where SQLite adds nothing. Behaviour matches the SQL store in
// packages/db; the shared suite in `testing/store-suite.ts` runs both.

import { ServiceError } from "./errors.js";
import { STAGES, compareTuples, sortTuple } from "./list.js";
import type {
  DealQueryResult,
  DealQuerySpec,
  ExternalIdRef,
  IdempotencyRecord,
  Job,
  NewEvent,
  OrgStore,
  RecordKind,
  Records,
  SearchResult,
  WebhookRow,
} from "./store.js";
import { normalise } from "./text.js";
import { newId } from "./ids.js";
import type { Deal, DomainEvent, FieldMeta, Stage, WebhookDelivery } from "./types.js";
import type { DealSummary } from "./views.js";

interface OrgData {
  records: { [K in RecordKind]: Map<string, Records[K]> };
  meta: Map<string, FieldMeta>;
  events: DomainEvent[];
  external: Map<string, ExternalIdRef>;
  redirects: Map<string, string>;
  idempotency: Map<string, IdempotencyRecord>;
  webhooks: Map<string, WebhookRow>;
  deliveries: WebhookDelivery[];
  jobs: Map<string, Job & { lockedUntil?: number }>;
}

export interface MemoryDatabase {
  readonly orgs: Map<string, OrgData>;
  /** Serialises writes per org, like SQLite's single writer. */
  readonly locks: Map<string, Promise<unknown>>;
}

export function createMemoryDatabase(): MemoryDatabase {
  return { orgs: new Map(), locks: new Map() };
}

const clone = <T>(v: T): T => structuredClone(v);

/** A stored job without its lease time, which the port does not expose. */
function jobOf(j: Job & { lockedUntil?: number }): Job {
  const out: Job & { lockedUntil?: number } = clone(j);
  delete out.lockedUntil;
  return out;
}
const metaKey = (entityId: string, field: string) => `${entityId}\u0000${field}`;
const extKey = (type: string, system: string, id: string) => `${type}\u0000${system}\u0000${id}`;

function emptyOrg(): OrgData {
  return {
    records: {
      deal: new Map(),
      company: new Map(),
      person: new Map(),
      interaction: new Map(),
      suggestion: new Map(),
    },
    meta: new Map(),
    events: [],
    external: new Map(),
    redirects: new Map(),
    idempotency: new Map(),
    webhooks: new Map(),
    deliveries: [],
    jobs: new Map(),
  };
}

export interface MemorySeed {
  companies?: Records["company"][];
  people?: Records["person"][];
  deals?: Records["deal"][];
  interactions?: Records["interaction"][];
  suggestions?: Records["suggestion"][];
  fieldMeta?: FieldMeta[];
}

/** Loads rows as they are, without events: the state a workspace starts from. */
export function seedMemoryStore(db: MemoryDatabase, orgId: string, seed: MemorySeed): void {
  const org = orgData(db, orgId);
  for (const r of seed.companies ?? []) org.records.company.set(r.id, clone(r));
  for (const r of seed.people ?? []) org.records.person.set(r.id, clone(r));
  for (const r of seed.deals ?? []) org.records.deal.set(r.id, clone(r));
  for (const r of seed.interactions ?? []) org.records.interaction.set(r.id, clone(r));
  for (const r of seed.suggestions ?? []) org.records.suggestion.set(r.id, clone(r));
  for (const m of seed.fieldMeta ?? []) org.meta.set(metaKey(m.entityId, m.field), clone(m));
}

function orgData(db: MemoryDatabase, orgId: string): OrgData {
  let org = db.orgs.get(orgId);
  if (!org) {
    org = emptyOrg();
    db.orgs.set(orgId, org);
  }
  return org;
}

export function memoryStore(db: MemoryDatabase, orgId: string): OrgStore {
  return makeStore(db, orgId, false);
}

function makeStore(db: MemoryDatabase, orgId: string, inTx: boolean): OrgStore {
  const org = () => orgData(db, orgId);

  function summary(deal: Deal): DealSummary {
    const out: DealSummary = clone(deal);
    const company = deal.companyId ? org().records.company.get(deal.companyId) : undefined;
    const person = deal.primaryPersonId
      ? org().records.person.get(deal.primaryPersonId)
      : undefined;
    if (company) out.companyName = company.name;
    if (person) out.contactName = person.name;
    return out;
  }

  const live = () => [...org().records.deal.values()].filter((d) => !d.archivedAt);

  function referenced(kind: RecordKind, id: string): boolean {
    const o = org();
    if (kind === "deal")
      return (
        [...o.records.interaction.values()].some((i) => i.dealId === id) ||
        [...o.records.suggestion.values()].some((s) => s.dealId === id)
      );
    if (kind === "company")
      return (
        [...o.records.deal.values()].some((d) => d.companyId === id) ||
        [...o.records.person.values()].some((p) => p.companyId === id)
      );
    if (kind === "person")
      return [...o.records.deal.values()].some((d) => d.primaryPersonId === id);
    return false;
  }

  const store: OrgStore = {
    orgId,

    async transaction(fn) {
      if (inTx) return fn(store);
      const previous = db.locks.get(orgId) ?? Promise.resolve();
      const run = previous.then(async () => {
        const snapshot = clone(org());
        try {
          return await fn(makeStore(db, orgId, true));
        } catch (error) {
          db.orgs.set(orgId, snapshot);
          throw error;
        }
      });
      db.locks.set(
        orgId,
        run.catch(() => undefined),
      );
      return run;
    },

    async get(kind, id) {
      const row = org().records[kind].get(id);
      return row ? clone(row) : undefined;
    },
    async put(kind, row) {
      (org().records[kind] as Map<string, typeof row>).set(row.id, clone(row));
    },
    async remove(kind, id) {
      if (referenced(kind, id))
        throw new ServiceError("conflict", `${kind} ${id} is still referenced by later changes`);
      org().records[kind].delete(id);
    },

    async fieldMeta(entityIds) {
      const ids = new Set(entityIds);
      return [...org().meta.values()]
        .filter((m) => ids.has(m.entityId))
        .sort((a, b) => a.entityId.localeCompare(b.entityId) || a.field.localeCompare(b.field))
        .map(clone);
    },
    async putFieldMeta(meta) {
      org().meta.set(metaKey(meta.entityId, meta.field), clone(meta));
    },
    async removeFieldMeta(entityId, field) {
      org().meta.delete(metaKey(entityId, field));
    },

    async dealSummary(id) {
      const deal = org().records.deal.get(id);
      return deal && !deal.archivedAt ? summary(deal) : undefined;
    },

    async queryDeals(spec: DealQuerySpec): Promise<DealQueryResult> {
      const sign = spec.dir === "asc" ? 1 : -1;
      const rows = live()
        .filter((d) => !spec.ownerId || d.ownerId === spec.ownerId)
        .filter((d) => !spec.stage || d.stage === spec.stage)
        .map(summary)
        .filter(
          (d) =>
            !spec.text ||
            [d.title, d.companyName, d.contactName, d.nextStep].some((f) =>
              normalise(f).includes(spec.text as string),
            ) ||
            (spec.refs ?? []).some((r) => r === d.companyRef || r === d.personRef),
        )
        .map((d) => ({ d, t: sortTuple(d, spec.sort, spec.dir) }))
        .sort((a, b) => sign * compareTuples(a.t, b.t));
      let start = 0;
      let end: number;
      if (spec.after) {
        const after = spec.after;
        start = rows.findIndex((r) => sign * compareTuples(r.t, after) > 0);
        if (start < 0) start = rows.length;
        end = Math.min(rows.length, start + spec.limit);
      } else if (spec.before) {
        const before = spec.before;
        end = rows.findIndex((r) => sign * compareTuples(r.t, before) >= 0);
        if (end < 0) end = rows.length;
        start = Math.max(0, end - spec.limit);
      } else end = Math.min(rows.length, spec.limit);
      const more = spec.before ? start > 0 : end < rows.length;
      return {
        rows: rows.slice(start, end).map((r) => r.d),
        total: rows.length,
        offset: start,
        more,
      };
    },

    async stageCounts(ownerId) {
      const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
      for (const d of live()) if (!ownerId || d.ownerId === ownerId) counts[d.stage] += 1;
      return counts;
    },

    async ownerIds() {
      const ids = new Set<string>();
      for (const d of live()) if (d.ownerId) ids.add(d.ownerId);
      return [...ids].sort();
    },

    async deskDeals(ownerId, doneSince) {
      return live()
        .filter((d) => d.ball !== null && (!ownerId || d.ownerId === ownerId))
        .filter((d) => d.ball !== "done" || d.waitingSince >= doneSince)
        .sort((a, b) => a.waitingSince.localeCompare(b.waitingSince) || (a.id < b.id ? -1 : 1))
        .map(summary);
    },

    async mineCounts() {
      const counts = new Map<string, number>();
      for (const d of live())
        if (d.ball === "mine" && d.ownerId) counts.set(d.ownerId, (counts.get(d.ownerId) ?? 0) + 1);
      return counts;
    },

    async search(terms, limit): Promise<SearchResult> {
      const matches = (fields: (string | undefined)[]) => {
        const hay = normalise(fields.filter(Boolean).join(" "));
        return terms.every((t) => hay.includes(t));
      };
      const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
      const deals = live()
        .map(summary)
        .filter((d) => matches([d.title, d.companyName, d.contactName]))
        .sort((a, b) => byKey(normalise(a.title), normalise(b.title)) || byKey(a.id, b.id))
        .slice(0, limit);
      const people: SearchResult["people"] = [];
      const persons = [...org().records.person.values()]
        .filter((p) => !p.archivedAt && matches([p.name, p.email]))
        .sort((a, b) => byKey(normalise(a.name), normalise(b.name)) || byKey(a.id, b.id));
      for (const p of persons) {
        if (people.length >= limit) break;
        const deal = live()
          .filter((d) => d.primaryPersonId === p.id)
          .sort((a, b) => byKey(a.id, b.id))[0];
        if (deal) people.push({ person: clone(p), deal: summary(deal) });
      }
      return { deals, people };
    },

    async interactionsForDeal(dealId) {
      return [...org().records.interaction.values()]
        .filter((i) => i.dealId === dealId)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || (a.id < b.id ? 1 : -1))
        .map(clone);
    },

    async interactionBySourceRef(sourceRef) {
      const found = [...org().records.interaction.values()].find((i) => i.sourceRef === sourceRef);
      return found ? clone(found) : undefined;
    },

    async dealsForRefs(refs) {
      return live()
        .filter((d) => refs.some((r) => r === d.companyRef || r === d.personRef))
        .sort((a, b) => b.waitingSince.localeCompare(a.waitingSince) || (a.id < b.id ? -1 : 1))
        .map(summary);
    },

    async meetingsBetween(from, to) {
      const deals = org().records.deal;
      return [...org().records.interaction.values()]
        .filter(
          (i) =>
            i.type === "meeting" &&
            i.occurredAt >= from &&
            i.occurredAt < to &&
            (!i.dealId || (deals.has(i.dealId) && !deals.get(i.dealId)!.archivedAt)),
        )
        .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || (a.id < b.id ? -1 : 1))
        .map(clone);
    },

    async suggestions(filter) {
      return [...org().records.suggestion.values()]
        .filter((s) => !filter.userId || s.userId === filter.userId)
        .filter((s) => !filter.raisedBy || s.raisedBy === filter.raisedBy)
        .filter((s) => !filter.dealId || s.dealId === filter.dealId)
        .filter((s) => !filter.status || s.status === filter.status)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1))
        .map(clone);
    },

    async appendEvents(events: readonly NewEvent[]) {
      const log = org().events;
      let seq = log.length ? log[log.length - 1]!.seq : 0;
      const out = events.map((e) => ({ ...clone(e), seq: ++seq }) as DomainEvent);
      log.push(...out);
      return out.map(clone);
    },
    async eventsForCommand(commandId) {
      return org()
        .events.filter((e) => e.commandId === commandId)
        .map(clone);
    },
    async eventsForEntity(entityId) {
      return org()
        .events.filter((e) => e.entityId === entityId)
        .map(clone);
    },
    async eventsSince(seq, limit) {
      return org()
        .events.filter((e) => e.seq > seq)
        .slice(0, limit)
        .map(clone);
    },
    async lastSeq() {
      const events = org().events;
      return events.length ? events[events.length - 1]!.seq : 0;
    },
    async markUndone(commandId, undoneBy) {
      for (const e of org().events)
        if (e.commandId === commandId && !e.undoneBy) e.undoneBy = undoneBy;
    },

    async findExternalId(entityType, system, externalId) {
      return org().external.get(extKey(entityType, system, externalId))?.entityId;
    },
    async putExternalId(ref) {
      org().external.set(extKey(ref.entityType, ref.system, ref.externalId), clone(ref));
    },
    async externalIdsFor(entityId) {
      return [...org().external.values()].filter((r) => r.entityId === entityId).map(clone);
    },
    async resolveRedirect(id) {
      return org().redirects.get(id);
    },

    async getIdempotency(key) {
      const rec = org().idempotency.get(key);
      return rec ? clone(rec) : undefined;
    },
    async putIdempotency(record) {
      if (org().idempotency.has(record.key))
        throw new ServiceError("conflict", `Idempotency key ${record.key} already used`);
      org().idempotency.set(record.key, clone(record));
    },

    webhooks: {
      async list() {
        return [...org().webhooks.values()]
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1))
          .map(clone);
      },
      async get(id) {
        const row = org().webhooks.get(id);
        return row ? clone(row) : undefined;
      },
      async put(row) {
        org().webhooks.set(row.id, clone(row));
      },
      async remove(id) {
        const o = org();
        o.webhooks.delete(id);
        o.deliveries = o.deliveries.filter((d) => d.webhookId !== id);
      },
      async addDelivery(d) {
        org().deliveries.push(clone(d));
      },
      async deliveries(webhookId, limit) {
        return org()
          .deliveries.filter((d) => d.webhookId === webhookId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? 1 : -1))
          .slice(0, limit)
          .map(clone);
      },
      async pruneDeliveries(webhookId, keep) {
        const o = org();
        const mine = o.deliveries
          .filter((d) => d.webhookId === webhookId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? 1 : -1));
        const drop = new Set(mine.slice(keep).map((d) => d.id));
        o.deliveries = o.deliveries.filter((d) => !drop.has(d.id));
      },
    },

    jobs: {
      async enqueue(job) {
        const id = newId("job");
        org().jobs.set(id, {
          id,
          type: job.type,
          payload: clone(job.payload ?? {}),
          status: "queued",
          runAt: job.runAt ?? new Date().toISOString(),
          attempts: 0,
        });
        return id;
      },
      async claim(workerId, leaseMs, at = new Date(), types) {
        const now = at.getTime();
        const due = [...org().jobs.values()]
          .filter((j) => !types || types.includes(j.type))
          .filter(
            (j) =>
              (j.status === "queued" && Date.parse(j.runAt) <= now) ||
              (j.status === "running" && (j.lockedUntil ?? 0) < now),
          )
          .sort((a, b) => a.runAt.localeCompare(b.runAt) || (a.id < b.id ? -1 : 1))[0];
        if (!due) return undefined;
        due.status = "running";
        due.lockedBy = workerId;
        due.lockedUntil = now + leaseMs;
        due.attempts += 1;
        return jobOf(due);
      },
      async complete(id) {
        const j = org().jobs.get(id);
        if (!j) return;
        j.status = "done";
        delete j.lockedBy;
        delete j.lockedUntil;
      },
      async fail(id, error, retryAt) {
        const j = org().jobs.get(id);
        if (!j) return;
        j.status = retryAt ? "queued" : "failed";
        if (retryAt) j.runAt = retryAt;
        j.lastError = error.slice(0, 1000);
        delete j.lockedBy;
        delete j.lockedUntil;
      },
      async list(status) {
        return [...org().jobs.values()]
          .filter((j) => !status || j.status === status)
          .sort((a, b) => a.runAt.localeCompare(b.runAt) || (a.id < b.id ? -1 : 1))
          .map(jobOf);
      },
    },
  };
  return store;
}
