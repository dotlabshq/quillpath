// The one door (architecture §3 rule 1). `forOrg(db, orgId)` returns the only
// query surface this package exports, and every statement it runs carries
// `org_id = orgId`. It implements core's OrgStore port, plus helpers for the
// tables the service layer does not use yet (commitments, meetings, merge
// candidates, jobs, id redirects).

import {
  BIG,
  ServiceError,
  newId,
  sortTuple,
  type DealQueryResult,
  type DealQuerySpec,
  type DomainEvent,
  type ExternalIdRef,
  type Job,
  type JobQueue,
  type NewEvent,
  type OrgStore,
  type RecordKind,
  type Records,
  type SearchResult,
  type SortTuple,
  type Stage,
  type WebhookDelivery,
  type WebhookRow,
  type WebhookStore,
} from "@quillpath/core";
import type { ResultSet } from "@libsql/client";
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { internalsOf, type Database, type Internals } from "./connect.ts";
import {
  companyFrom,
  companyRow,
  dealFrom,
  dealRow,
  eventFrom,
  fieldMetaFrom,
  fieldMetaRow,
  interactionFrom,
  interactionRow,
  personFrom,
  personRow,
  suggestionFrom,
  suggestionRow,
  toIso,
  toMs,
} from "./rows.ts";
import * as s from "./schema.ts";

type Q = BaseSQLiteDatabase<"async", ResultSet, typeof s>;

export interface Commitment {
  id: string;
  dealId: string;
  who: "us" | "them";
  text: string;
  dueOn?: string;
  status: "open" | "kept" | "dropped";
  sourceRef?: string;
}

export interface Meeting {
  id: string;
  dealId: string;
  startsAt: string;
  durationMin: number;
  calendarEventRef?: string;
}

export interface MergeCandidate {
  id: string;
  entityA: string;
  entityB: string;
  confidence: number;
  reason?: string;
  status: "open" | "merged" | "rejected";
}

export type { Job };

/** OrgStore plus the tables no service reads yet. Everything here is scoped to one org. */
export interface OrgDb extends OrgStore {
  transaction<T>(fn: (tx: OrgDb) => Promise<T>): Promise<T>;
  commitments: {
    add(c: Omit<Commitment, "id"> & { id?: string }): Promise<string>;
    forDeal(dealId: string): Promise<Commitment[]>;
  };
  meetings: {
    add(m: Omit<Meeting, "id"> & { id?: string }): Promise<string>;
    forDeal(dealId: string): Promise<Meeting[]>;
  };
  mergeCandidates: {
    add(m: Omit<MergeCandidate, "id" | "status"> & { id?: string }): Promise<string>;
    list(status?: MergeCandidate["status"]): Promise<MergeCandidate[]>;
  };
  redirects: {
    add(oldId: string, newId: string): Promise<void>;
  };
  /** A person's private calendar feed: the sha-256 of its token, one per person. */
  calendarFeeds: {
    set(userId: string, tokenHash: string): Promise<void>;
    remove(userId: string): Promise<void>;
    forUser(userId: string): Promise<{ createdAt: string } | undefined>;
    /** The person a token's hash belongs to, in this org. */
    userForToken(tokenHash: string): Promise<string | undefined>;
  };
  readonly jobs: JobQueue;
  readonly webhooks: WebhookStore;
}

const RANK = sql.raw(
  `(CASE "deals"."stage" WHEN 'new' THEN 0 WHEN 'talking' THEN 1 WHEN 'proposal' THEN 2 WHEN 'won' THEN 3 ELSE 4 END)`,
);
const RECENCY = sql.raw(`(${BIG} - coalesce("deals"."last_contact_at", 0))`);

/** The SQL twin of core's `sortTuple`. */
function sortExprs(spec: Pick<DealQuerySpec, "sort" | "dir">): [SQL, SQL] {
  switch (spec.sort) {
    case "title":
      return [sql`${s.deals.titleKey}`, RANK];
    case "nextStep":
      return [sql`coalesce(${s.deals.nextStepKey}, '')`, RANK];
    case "lastContact":
      return [RECENCY, RANK];
    case "value":
      return [sql.raw(`coalesce("deals"."value_minor", ${spec.dir === "asc" ? BIG : -BIG})`), RANK];
    case "stage":
      return [RANK, RECENCY];
  }
}

function causeChain(error: unknown): string {
  const parts: string[] = [];
  let e: unknown = error;
  for (let i = 0; e instanceof Error && i < 5; i++) {
    parts.push(e.message);
    e = (e as { cause?: unknown }).cause;
  }
  return parts.join(" | ");
}

/** Turns constraint failures into service errors; anything else is rethrown. */
function mapError(error: unknown, what: string): never {
  const text = causeChain(error);
  if (/FOREIGN KEY constraint failed/i.test(text))
    throw new ServiceError("conflict", `${what}: still referenced by other records`);
  if (/UNIQUE constraint failed/i.test(text))
    throw new ServiceError("conflict", `${what}: already exists`);
  throw error;
}

const json = (v: unknown) => JSON.stringify(v ?? null);

export function forOrg(db: Database, orgId: string): OrgDb {
  if (typeof orgId !== "string" || orgId.length === 0) throw new Error("forOrg needs an org id");
  return build(internalsOf(db), orgId, undefined);
}

function build(internals: Internals, orgId: string, tx: Q | undefined): OrgDb {
  const q = async (): Promise<Q> => tx ?? ((await internals.orm()) as unknown as Q);
  const org = <T extends { orgId: unknown }>(table: T) =>
    eq(table.orgId as typeof s.deals.orgId, orgId);

  /** Writes outside an explicit transaction still queue behind in-process writers. */
  const write = <T>(fn: (o: Q) => Promise<T>): Promise<T> =>
    tx ? fn(tx) : internals.serialiseWrites(async () => fn(await q()));

  const tables = {
    deal: s.deals,
    company: s.companies,
    person: s.people,
    interaction: s.interactions,
    suggestion: s.suggestions,
  } as const;

  function rowFor<K extends RecordKind>(kind: K, row: Records[K], now: number) {
    switch (kind) {
      case "deal":
        return dealRow(orgId, row as Records["deal"], now);
      case "company":
        return companyRow(orgId, row as Records["company"], now);
      case "person":
        return personRow(orgId, row as Records["person"], now);
      case "interaction":
        return interactionRow(orgId, row as Records["interaction"], now);
      default:
        return suggestionRow(orgId, row as Records["suggestion"]);
    }
  }

  function fromRow<K extends RecordKind>(kind: K, row: unknown): Records[K] {
    const map = {
      deal: dealFrom,
      company: companyFrom,
      person: personFrom,
      interaction: interactionFrom,
      suggestion: suggestionFrom,
    } as const;
    return (map[kind] as (r: unknown) => Records[K])(row);
  }

  const summaryQuery = (o: Q) =>
    o
      .select({ deal: s.deals, companyName: s.companies.name, contactName: s.people.name })
      .from(s.deals)
      .leftJoin(
        s.companies,
        and(eq(s.companies.orgId, s.deals.orgId), eq(s.companies.id, s.deals.companyId)),
      )
      .leftJoin(
        s.people,
        and(eq(s.people.orgId, s.deals.orgId), eq(s.people.id, s.deals.primaryPersonId)),
      );

  const countQuery = (o: Q) =>
    o
      .select({ n: sql<number>`count(*)` })
      .from(s.deals)
      .leftJoin(
        s.companies,
        and(eq(s.companies.orgId, s.deals.orgId), eq(s.companies.id, s.deals.companyId)),
      )
      .leftJoin(
        s.people,
        and(eq(s.people.orgId, s.deals.orgId), eq(s.people.id, s.deals.primaryPersonId)),
      );

  type SummaryRow = {
    deal: typeof s.deals.$inferSelect;
    companyName: string | null;
    contactName: string | null;
  };
  const toSummary = (r: SummaryRow) => {
    const out = { ...dealFrom(r.deal) } as ReturnType<typeof dealFrom> & {
      companyName?: string;
      contactName?: string;
    };
    if (r.companyName !== null) out.companyName = r.companyName;
    if (r.contactName !== null) out.contactName = r.contactName;
    return out;
  };

  const liveDeals = () => [org(s.deals), isNull(s.deals.archivedAt)];

  const store: OrgDb = {
    orgId,

    async transaction<T>(fn: (t: OrgDb) => Promise<T>): Promise<T> {
      if (tx) return fn(store);
      return internals.serialiseWrites(async () => {
        const orm = await internals.orm();
        return orm.transaction(async (t) => fn(build(internals, orgId, t as unknown as Q)));
      });
    },

    async get(kind, id) {
      const table = tables[kind];
      const rows = await (
        await q()
      )
        .select()
        .from(table)
        .where(and(org(table), eq(table.id, id)))
        .limit(1);
      return rows[0] ? fromRow(kind, rows[0]) : undefined;
    },

    async put(kind, row) {
      const table = tables[kind];
      const values = rowFor(kind, row, Date.now()) as Record<string, unknown>;
      const set: Record<string, unknown> = { ...values };
      delete set["orgId"];
      delete set["id"];
      if (kind !== "deal" && kind !== "suggestion") delete set["createdAt"];
      await write(async (o) => {
        try {
          await o
            .insert(table)
            .values(values as never)
            .onConflictDoUpdate({ target: [table.orgId, table.id], set: set as never });
        } catch (error) {
          mapError(error, `${kind} ${row.id}`);
        }
      });
    },

    async remove(kind, id) {
      const table = tables[kind];
      await write(async (o) => {
        try {
          await o.delete(table).where(and(org(table), eq(table.id, id)));
        } catch (error) {
          mapError(error, `${kind} ${id}`);
        }
      });
    },

    async fieldMeta(entityIds) {
      if (entityIds.length === 0) return [];
      const rows = await (
        await q()
      )
        .select()
        .from(s.fieldMeta)
        .where(and(org(s.fieldMeta), inArray(s.fieldMeta.entityId, [...entityIds])))
        .orderBy(asc(s.fieldMeta.entityId), asc(s.fieldMeta.field));
      return rows.map(fieldMetaFrom);
    },

    async putFieldMeta(meta) {
      const values = fieldMetaRow(orgId, meta, Date.now());
      const set = {
        source: values.source,
        confidence: values.confidence,
        sourceRef: values.sourceRef,
        reason: values.reason,
        locked: values.locked,
        updatedAt: values.updatedAt,
      };
      await write((o) =>
        o
          .insert(s.fieldMeta)
          .values(values)
          .onConflictDoUpdate({
            target: [s.fieldMeta.orgId, s.fieldMeta.entityId, s.fieldMeta.field],
            set,
          }),
      );
    },

    async removeFieldMeta(entityId, field) {
      await write((o) =>
        o
          .delete(s.fieldMeta)
          .where(
            and(org(s.fieldMeta), eq(s.fieldMeta.entityId, entityId), eq(s.fieldMeta.field, field)),
          ),
      );
    },

    async dealSummary(id) {
      const rows = await summaryQuery(await q())
        .where(and(...liveDeals(), eq(s.deals.id, id)))
        .limit(1);
      return rows[0] ? toSummary(rows[0]) : undefined;
    },

    async queryDeals(spec): Promise<DealQueryResult> {
      const o = await q();
      const filters: SQL[] = [...liveDeals()];
      if (spec.ownerId) filters.push(eq(s.deals.ownerId, spec.ownerId));
      if (spec.stage) filters.push(eq(s.deals.stage, spec.stage));
      if (spec.text) {
        const t = spec.text;
        const refs = spec.refs?.length
          ? sql` OR ${inArray(s.deals.companyRef, [...spec.refs])} OR ${inArray(s.deals.personRef, [...spec.refs])}`
          : sql``;
        filters.push(
          sql`(instr(${s.deals.titleKey}, ${t}) > 0 OR instr(coalesce(${s.companies.nameKey}, ''), ${t}) > 0 OR instr(coalesce(${s.people.nameKey}, ''), ${t}) > 0 OR instr(coalesce(${s.deals.nextStepKey}, ''), ${t}) > 0${refs})`,
        );
      }
      const [v1, v2] = sortExprs(spec);
      const tuple = sql`(${v1}, ${v2}, ${s.deals.id})`;
      const at = (t: SortTuple) => sql`(${t[0]}, ${t[1]}, ${t[2]})`;
      const forward = spec.dir === "asc";
      // "after" in the requested order is ">" ascending and "<" descending.
      const afterOp = sql.raw(forward ? ">" : "<");
      const beforeOp = sql.raw(forward ? "<" : ">");
      const order = (reverse: boolean) => {
        const d = sql.raw(forward !== reverse ? "ASC" : "DESC");
        return [sql`${v1} ${d}`, sql`${v2} ${d}`, sql`${s.deals.id} ${d}`];
      };

      const where = and(...filters);
      const [{ n: total } = { n: 0 }] = await countQuery(o).where(where);

      let rows: SummaryRow[];
      let more: boolean;
      if (spec.before) {
        const got = await summaryQuery(o)
          .where(and(where, sql`${tuple} ${beforeOp} ${at(spec.before)}`))
          .orderBy(...order(true))
          .limit(spec.limit + 1);
        more = got.length > spec.limit;
        rows = got.slice(0, spec.limit).reverse();
      } else {
        const got = await summaryQuery(o)
          .where(spec.after ? and(where, sql`${tuple} ${afterOp} ${at(spec.after)}`) : where)
          .orderBy(...order(false))
          .limit(spec.limit + 1);
        more = got.length > spec.limit;
        rows = got.slice(0, spec.limit);
      }

      // Rows ordered before the first one. Its position is core's sortTuple,
      // which the SQL tuple mirrors (the shared store suite checks they agree).
      let offset = 0;
      const first = rows[0];
      if (first) {
        const position = sortTuple(toSummary(first), spec.sort, spec.dir);
        const [{ n } = { n: 0 }] = await countQuery(o).where(
          and(where, sql`${tuple} ${beforeOp} ${at(position)}`),
        );
        offset = Number(n);
      } else if (spec.after) offset = Number(total);
      return { rows: rows.map(toSummary), total: Number(total), offset, more };
    },

    async stageCounts(ownerId) {
      const filters = [...liveDeals()];
      if (ownerId) filters.push(eq(s.deals.ownerId, ownerId));
      const rows = await (
        await q()
      )
        .select({ stage: s.deals.stage, n: sql<number>`count(*)` })
        .from(s.deals)
        .where(and(...filters))
        .groupBy(s.deals.stage);
      const counts = { new: 0, talking: 0, proposal: 0, won: 0, lost: 0 } as Record<Stage, number>;
      for (const r of rows) counts[r.stage as Stage] = Number(r.n);
      return counts;
    },

    async deskDeals(ownerId, doneSince) {
      const filters = [...liveDeals(), isNotNull(s.deals.ball)];
      if (ownerId) filters.push(eq(s.deals.ownerId, ownerId));
      filters.push(
        or(ne(s.deals.ball, "done"), sql`${s.deals.waitingSince} >= ${toMs(doneSince)}`) as SQL,
      );
      const rows = await summaryQuery(await q())
        .where(and(...filters))
        .orderBy(asc(s.deals.waitingSince), asc(s.deals.id));
      return rows.map(toSummary);
    },

    async mineCounts() {
      const rows = await (
        await q()
      )
        .select({ owner: s.deals.ownerId, n: sql<number>`count(*)` })
        .from(s.deals)
        .where(and(...liveDeals(), eq(s.deals.ball, "mine"), isNotNull(s.deals.ownerId)))
        .groupBy(s.deals.ownerId);
      return new Map(rows.map((r) => [r.owner as string, Number(r.n)]));
    },

    async ownerIds() {
      const rows = await (
        await q()
      )
        .selectDistinct({ owner: s.deals.ownerId })
        .from(s.deals)
        .where(and(...liveDeals(), isNotNull(s.deals.ownerId)))
        .orderBy(asc(s.deals.ownerId));
      return rows.map((r) => r.owner as string);
    },

    async search(terms, limit): Promise<SearchResult> {
      const o = await q();
      const fts = terms.length > 0 && (await internals.searchIndex());
      let dealMatch: SQL | undefined;
      let personMatch: SQL | undefined;
      if (terms.length && fts) {
        const words = terms.map((t) => `"${t.replaceAll('"', '""')}"*`).join(" ");
        const hits = (type: string, nameOnly: boolean) =>
          sql`(SELECT entity_id FROM search_fts WHERE search_fts MATCH ${nameOnly ? `name : (${words})` : words} AND org_id = ${orgId} AND entity_type = ${type})`;
        dealMatch = sql`(${s.deals.id} IN ${hits("deal", true)} OR ${s.deals.companyId} IN ${hits("company", true)} OR ${s.deals.primaryPersonId} IN ${hits("person", true)})`;
        personMatch = sql`"people"."id" IN ${hits("person", false)}`;
      } else if (terms.length) {
        const hay = sql`(${s.deals.titleKey} || ' ' || coalesce(${s.companies.nameKey}, '') || ' ' || coalesce(${s.people.nameKey}, ''))`;
        dealMatch = and(...terms.map((t) => sql`instr(${hay}, ${t}) > 0`));
        const phay = sql.raw(`("people"."name_key" || ' ' || coalesce("people"."email_key", ''))`);
        personMatch = and(...terms.map((t) => sql`instr(${phay}, ${t}) > 0`));
      }
      const deals = await summaryQuery(o)
        .where(and(...liveDeals(), ...(dealMatch ? [dealMatch] : [])))
        .orderBy(asc(s.deals.titleKey), asc(s.deals.id))
        .limit(limit);

      // Single-table selects render columns unqualified, so the correlated
      // subquery names the outer table explicitly.
      const firstDeal = sql<
        string | null
      >`(SELECT d2.id FROM "deals" d2 WHERE d2.org_id = "people"."org_id" AND d2.primary_person_id = "people"."id" AND d2.archived_at IS NULL ORDER BY d2.id LIMIT 1)`;
      const persons = await o
        .select({ person: s.people, dealId: firstDeal })
        .from(s.people)
        .where(
          and(
            org(s.people),
            isNull(s.people.archivedAt),
            sql`${firstDeal} IS NOT NULL`,
            ...(personMatch ? [personMatch] : []),
          ),
        )
        .orderBy(asc(s.people.nameKey), asc(s.people.id))
        .limit(limit);
      const dealIds = persons.map((p) => p.dealId as string);
      const summaries = dealIds.length
        ? new Map(
            (await summaryQuery(o).where(and(...liveDeals(), inArray(s.deals.id, dealIds)))).map(
              (r) => [r.deal.id, toSummary(r)],
            ),
          )
        : new Map();
      return {
        deals: deals.map(toSummary),
        people: persons.flatMap((p) => {
          const deal = summaries.get(p.dealId as string);
          return deal ? [{ person: personFrom(p.person), deal }] : [];
        }),
      };
    },

    async interactionBySourceRef(sourceRef) {
      const rows = await (
        await q()
      )
        .select()
        .from(s.interactions)
        .where(and(org(s.interactions), eq(s.interactions.sourceRef, sourceRef)))
        .limit(1);
      return rows[0] ? interactionFrom(rows[0]) : undefined;
    },

    async dealsForRefs(refs) {
      if (!refs.length) return [];
      const rows = await summaryQuery(await q())
        .where(
          and(
            ...liveDeals(),
            or(inArray(s.deals.companyRef, [...refs]), inArray(s.deals.personRef, [...refs])),
          ),
        )
        .orderBy(sql`${s.deals.waitingSince} DESC`, asc(s.deals.id));
      return rows.map(toSummary);
    },

    async meetingsBetween(from, to) {
      const o = await q();
      const rows = await o
        .select({ i: s.interactions })
        .from(s.interactions)
        .leftJoin(
          s.deals,
          and(eq(s.deals.orgId, s.interactions.orgId), eq(s.deals.id, s.interactions.dealId)),
        )
        .where(
          and(
            org(s.interactions),
            eq(s.interactions.type, "meeting"),
            sql`${s.interactions.occurredAt} >= ${toMs(from)}`,
            sql`${s.interactions.occurredAt} < ${toMs(to)}`,
            or(isNull(s.interactions.dealId), isNull(s.deals.archivedAt)),
          ),
        )
        .orderBy(asc(s.interactions.occurredAt), asc(s.interactions.id));
      return rows.map((r) => interactionFrom(r.i));
    },

    async interactionsForDeal(dealId) {
      const rows = await (
        await q()
      )
        .select()
        .from(s.interactions)
        .where(and(org(s.interactions), eq(s.interactions.dealId, dealId)))
        .orderBy(sql`${s.interactions.occurredAt} DESC`, sql`${s.interactions.id} DESC`);
      return rows.map(interactionFrom);
    },

    async suggestions(filter) {
      const filters: SQL[] = [org(s.suggestions)];
      if (filter.userId) filters.push(eq(s.suggestions.userId, filter.userId));
      if (filter.raisedBy) filters.push(eq(s.suggestions.raisedBy, filter.raisedBy));
      if (filter.dealId) filters.push(eq(s.suggestions.dealId, filter.dealId));
      if (filter.status) filters.push(eq(s.suggestions.status, filter.status));
      const rows = await (
        await q()
      )
        .select()
        .from(s.suggestions)
        .where(and(...filters))
        .orderBy(asc(s.suggestions.createdAt), asc(s.suggestions.id));
      return rows.map(suggestionFrom);
    },

    async appendEvents(events: readonly NewEvent[]): Promise<DomainEvent[]> {
      if (events.length === 0) return [];
      return write(async (o) => {
        const [{ max } = { max: 0 }] = await o
          .select({ max: sql<number>`coalesce(max(${s.events.seq}), 0)` })
          .from(s.events)
          .where(org(s.events));
        let seq = Number(max);
        const rows = events.map((e) => ({
          orgId,
          seq: ++seq,
          id: e.id,
          commandId: e.commandId,
          actor: e.actorId,
          actorType: e.actorType,
          entityType: e.entityType,
          entityId: e.entityId,
          action: e.action,
          before: e.before === null || e.before === undefined ? null : json(e.before),
          after: e.after === null || e.after === undefined ? null : json(e.after),
          undoneBy: null,
          createdAt: toMs(e.createdAt),
        }));
        await o.insert(s.events).values(rows);
        return rows.map(eventFrom);
      });
    },

    async eventsForCommand(commandId) {
      const rows = await (
        await q()
      )
        .select()
        .from(s.events)
        .where(and(org(s.events), eq(s.events.commandId, commandId)))
        .orderBy(asc(s.events.seq));
      return rows.map(eventFrom);
    },

    async eventsForEntity(entityId) {
      const rows = await (
        await q()
      )
        .select()
        .from(s.events)
        .where(and(org(s.events), eq(s.events.entityId, entityId)))
        .orderBy(asc(s.events.seq));
      return rows.map(eventFrom);
    },

    async eventsSince(seq, limit) {
      const rows = await (
        await q()
      )
        .select()
        .from(s.events)
        .where(and(org(s.events), sql`${s.events.seq} > ${seq}`))
        .orderBy(asc(s.events.seq))
        .limit(limit);
      return rows.map(eventFrom);
    },

    async lastSeq() {
      const [row] = await (
        await q()
      )
        .select({ seq: sql<number | null>`max(${s.events.seq})` })
        .from(s.events)
        .where(org(s.events));
      return row?.seq ?? 0;
    },

    async markUndone(commandId, undoneBy) {
      await write((o) =>
        o
          .update(s.events)
          .set({ undoneBy })
          .where(and(org(s.events), eq(s.events.commandId, commandId), isNull(s.events.undoneBy))),
      );
    },

    async findExternalId(entityType, system, externalId) {
      const rows = await (
        await q()
      )
        .select({ entityId: s.externalIds.entityId })
        .from(s.externalIds)
        .where(
          and(
            org(s.externalIds),
            eq(s.externalIds.system, system),
            eq(s.externalIds.entityType, entityType),
            eq(s.externalIds.externalId, externalId),
          ),
        )
        .limit(1);
      return rows[0]?.entityId;
    },

    async putExternalId(ref) {
      await write(async (o) => {
        try {
          await o.insert(s.externalIds).values({ orgId, ...ref, createdAt: Date.now() });
        } catch (error) {
          mapError(error, `external id ${ref.system}:${ref.externalId}`);
        }
      });
    },

    async externalIdsFor(entityId) {
      const rows = await (
        await q()
      )
        .select()
        .from(s.externalIds)
        .where(and(org(s.externalIds), eq(s.externalIds.entityId, entityId)))
        .orderBy(asc(s.externalIds.system), asc(s.externalIds.externalId));
      return rows.map((r): ExternalIdRef => ({
        entityType: r.entityType as ExternalIdRef["entityType"],
        entityId: r.entityId,
        system: r.system,
        externalId: r.externalId,
      }));
    },

    async resolveRedirect(id) {
      const rows = await (
        await q()
      )
        .select({ newId: s.idRedirects.newId })
        .from(s.idRedirects)
        .where(and(org(s.idRedirects), eq(s.idRedirects.oldId, id)))
        .limit(1);
      return rows[0]?.newId;
    },

    async getIdempotency(key) {
      const rows = await (
        await q()
      )
        .select()
        .from(s.idempotencyKeys)
        .where(and(org(s.idempotencyKeys), eq(s.idempotencyKeys.key, key)))
        .limit(1);
      const r = rows[0];
      return r
        ? {
            key: r.key,
            requestHash: r.requestHash,
            result: JSON.parse(r.result),
            createdAt: toIso(r.createdAt),
          }
        : undefined;
    },

    async putIdempotency(record) {
      await write(async (o) => {
        try {
          await o.insert(s.idempotencyKeys).values({
            orgId,
            key: record.key,
            requestHash: record.requestHash,
            result: json(record.result),
            createdAt: toMs(record.createdAt),
          });
        } catch (error) {
          mapError(error, `idempotency key ${record.key}`);
        }
      });
    },

    // ---- tables without a service yet ----------------------------------------------

    commitments: {
      async add(c) {
        const id = c.id ?? newId("commitment");
        const now = Date.now();
        await write((o) =>
          o.insert(s.commitments).values({
            orgId,
            id,
            dealId: c.dealId,
            who: c.who,
            text: c.text,
            dueOn: c.dueOn ?? null,
            status: c.status,
            sourceRef: c.sourceRef ?? null,
            createdAt: now,
            updatedAt: now,
          }),
        );
        return id;
      },
      async forDeal(dealId) {
        const rows = await (
          await q()
        )
          .select()
          .from(s.commitments)
          .where(and(org(s.commitments), eq(s.commitments.dealId, dealId)))
          .orderBy(asc(s.commitments.createdAt), asc(s.commitments.id));
        return rows.map((r) => {
          const c: Commitment = {
            id: r.id,
            dealId: r.dealId,
            who: r.who as Commitment["who"],
            text: r.text,
            status: r.status as Commitment["status"],
          };
          if (r.dueOn) c.dueOn = r.dueOn;
          if (r.sourceRef) c.sourceRef = r.sourceRef;
          return c;
        });
      },
    },

    meetings: {
      async add(m) {
        const id = m.id ?? newId("meeting");
        await write((o) =>
          o.insert(s.meetings).values({
            orgId,
            id,
            dealId: m.dealId,
            startsAt: toMs(m.startsAt),
            durationMin: m.durationMin,
            calendarEventRef: m.calendarEventRef ?? null,
            createdAt: Date.now(),
          }),
        );
        return id;
      },
      async forDeal(dealId) {
        const rows = await (
          await q()
        )
          .select()
          .from(s.meetings)
          .where(and(org(s.meetings), eq(s.meetings.dealId, dealId)))
          .orderBy(asc(s.meetings.startsAt), asc(s.meetings.id));
        return rows.map((r) => {
          const m: Meeting = {
            id: r.id,
            dealId: r.dealId,
            startsAt: toIso(r.startsAt),
            durationMin: r.durationMin,
          };
          if (r.calendarEventRef) m.calendarEventRef = r.calendarEventRef;
          return m;
        });
      },
    },

    mergeCandidates: {
      async add(m) {
        const id = m.id ?? newId("merge");
        await write((o) =>
          o.insert(s.mergeCandidates).values({
            orgId,
            id,
            entityA: m.entityA,
            entityB: m.entityB,
            confidence: m.confidence,
            reason: m.reason ?? null,
            status: "open",
            createdAt: Date.now(),
          }),
        );
        return id;
      },
      async list(status) {
        const rows = await (
          await q()
        )
          .select()
          .from(s.mergeCandidates)
          .where(
            and(org(s.mergeCandidates), ...(status ? [eq(s.mergeCandidates.status, status)] : [])),
          )
          .orderBy(asc(s.mergeCandidates.createdAt), asc(s.mergeCandidates.id));
        return rows.map((r) => {
          const m: MergeCandidate = {
            id: r.id,
            entityA: r.entityA,
            entityB: r.entityB,
            confidence: r.confidence,
            status: r.status as MergeCandidate["status"],
          };
          if (r.reason) m.reason = r.reason;
          return m;
        });
      },
    },

    redirects: {
      async add(oldId, target) {
        await write((o) =>
          o
            .insert(s.idRedirects)
            .values({ orgId, oldId, newId: target, createdAt: Date.now() })
            .onConflictDoUpdate({
              target: [s.idRedirects.orgId, s.idRedirects.oldId],
              set: { newId: target },
            }),
        );
      },
    },

    calendarFeeds: {
      async set(userId, tokenHash) {
        await write((o) =>
          o
            .insert(s.calendarFeeds)
            .values({ orgId, userId, tokenHash, createdAt: Date.now() })
            .onConflictDoUpdate({
              target: [s.calendarFeeds.orgId, s.calendarFeeds.userId],
              set: { tokenHash, createdAt: Date.now() },
            }),
        );
      },
      async remove(userId) {
        await write((o) =>
          o
            .delete(s.calendarFeeds)
            .where(and(eq(s.calendarFeeds.orgId, orgId), eq(s.calendarFeeds.userId, userId))),
        );
      },
      async forUser(userId) {
        const [row] = await (
          await q()
        )
          .select({ createdAt: s.calendarFeeds.createdAt })
          .from(s.calendarFeeds)
          .where(and(eq(s.calendarFeeds.orgId, orgId), eq(s.calendarFeeds.userId, userId)));
        return row ? { createdAt: toIso(row.createdAt) } : undefined;
      },
      async userForToken(tokenHash) {
        const [row] = await (
          await q()
        )
          .select({ userId: s.calendarFeeds.userId })
          .from(s.calendarFeeds)
          .where(and(eq(s.calendarFeeds.orgId, orgId), eq(s.calendarFeeds.tokenHash, tokenHash)));
        return row?.userId;
      },
    },

    jobs: {
      async enqueue(job) {
        const id = newId("job");
        const now = Date.now();
        await write((o) =>
          o.insert(s.jobs).values({
            orgId,
            id,
            type: job.type,
            payload: json(job.payload ?? {}),
            status: "queued",
            runAt: job.runAt ? toMs(job.runAt) : now,
            attempts: 0,
            createdAt: now,
            updatedAt: now,
          }),
        );
        return id;
      },
      async claim(workerId, leaseMs, at = new Date(), types) {
        const now = at.getTime();
        if (types && types.length === 0) return undefined;
        const ofType = types
          ? sql` AND j.type IN (${sql.join(
              types.map((t) => sql`${t}`),
              sql`, `,
            )})`
          : sql``;
        const due = sql`(SELECT j.id FROM ${s.jobs} j WHERE j.org_id = ${orgId}${ofType} AND ((j.status = 'queued' AND j.run_at <= ${now}) OR (j.status = 'running' AND j.locked_until < ${now})) ORDER BY j.run_at, j.id LIMIT 1)`;
        const rows = await write((o) =>
          o
            .update(s.jobs)
            .set({
              status: "running",
              lockedBy: workerId,
              lockedUntil: now + leaseMs,
              attempts: sql`${s.jobs.attempts} + 1`,
              updatedAt: now,
            })
            .where(and(org(s.jobs), sql`${s.jobs.id} = ${due}`))
            .returning(),
        );
        const r = rows[0];
        return r ? jobFrom(r) : undefined;
      },
      async complete(id) {
        await write((o) =>
          o
            .update(s.jobs)
            .set({ status: "done", lockedBy: null, lockedUntil: null, updatedAt: Date.now() })
            .where(and(org(s.jobs), eq(s.jobs.id, id))),
        );
      },
      async fail(id, error, retryAt) {
        await write((o) =>
          o
            .update(s.jobs)
            .set({
              status: retryAt ? "queued" : "failed",
              runAt: retryAt ? toMs(retryAt) : sql`${s.jobs.runAt}`,
              lastError: error.slice(0, 1000),
              lockedBy: null,
              lockedUntil: null,
              updatedAt: Date.now(),
            })
            .where(and(org(s.jobs), eq(s.jobs.id, id))),
        );
      },
      async list(status) {
        const rows = await (
          await q()
        )
          .select()
          .from(s.jobs)
          .where(and(org(s.jobs), ...(status ? [eq(s.jobs.status, status)] : [])))
          .orderBy(asc(s.jobs.runAt), asc(s.jobs.id));
        return rows.map(jobFrom);
      },
    },

    webhooks: {
      async list() {
        const rows = await (
          await q()
        )
          .select()
          .from(s.webhooks)
          .where(org(s.webhooks))
          .orderBy(asc(s.webhooks.createdAt), asc(s.webhooks.id));
        return rows.map(webhookFrom);
      },
      async get(id) {
        const rows = await (
          await q()
        )
          .select()
          .from(s.webhooks)
          .where(and(org(s.webhooks), eq(s.webhooks.id, id)));
        return rows[0] ? webhookFrom(rows[0]) : undefined;
      },
      async put(row) {
        const values = webhookRow(orgId, row);
        await write((o) =>
          o
            .insert(s.webhooks)
            .values(values)
            .onConflictDoUpdate({ target: [s.webhooks.orgId, s.webhooks.id], set: values }),
        );
      },
      async remove(id) {
        await write(async (o) => {
          await o
            .delete(s.webhookDeliveries)
            .where(and(org(s.webhookDeliveries), eq(s.webhookDeliveries.webhookId, id)));
          await o.delete(s.webhooks).where(and(org(s.webhooks), eq(s.webhooks.id, id)));
        });
      },
      async addDelivery(d) {
        await write((o) => o.insert(s.webhookDeliveries).values(deliveryRow(orgId, d)));
      },
      async deliveries(webhookId, limit) {
        const rows = await (
          await q()
        )
          .select()
          .from(s.webhookDeliveries)
          .where(and(org(s.webhookDeliveries), eq(s.webhookDeliveries.webhookId, webhookId)))
          .orderBy(sql`${s.webhookDeliveries.createdAt} desc`, sql`${s.webhookDeliveries.id} desc`)
          .limit(limit);
        return rows.map(deliveryFrom);
      },
      async pruneDeliveries(webhookId, keep) {
        const d = s.webhookDeliveries;
        await write((o) =>
          o
            .delete(d)
            .where(
              and(
                org(d),
                eq(d.webhookId, webhookId),
                sql`${d.id} NOT IN (SELECT x.id FROM ${d} x WHERE x.org_id = ${orgId} AND x.webhook_id = ${webhookId} ORDER BY x.created_at DESC, x.id DESC LIMIT ${keep})`,
              ),
            ),
        );
      },
    },
  };
  return store;
}

function webhookRow(orgId: string, w: WebhookRow): typeof s.webhooks.$inferInsert {
  return {
    orgId,
    id: w.id,
    url: w.url,
    secret: w.secret,
    events: json(w.events),
    description: w.description ?? null,
    status: w.status,
    disabledReason: w.disabledReason ?? null,
    failureCount: w.failureCount,
    cursor: w.cursor,
    lastDeliveryAt: w.lastDeliveryAt ? toMs(w.lastDeliveryAt) : null,
    lastStatus: w.lastStatus ?? null,
    createdAt: toMs(w.createdAt),
    updatedAt: toMs(w.updatedAt),
  };
}

function webhookFrom(r: typeof s.webhooks.$inferSelect): WebhookRow {
  const w: WebhookRow = {
    id: r.id,
    url: r.url,
    secret: r.secret,
    events: JSON.parse(r.events) as string[],
    status: r.status as WebhookRow["status"],
    failureCount: r.failureCount,
    cursor: r.cursor,
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
  };
  if (r.description !== null) w.description = r.description;
  if (r.disabledReason) w.disabledReason = r.disabledReason as "manual" | "failures";
  if (r.lastDeliveryAt !== null) w.lastDeliveryAt = toIso(r.lastDeliveryAt);
  if (r.lastStatus) w.lastStatus = r.lastStatus as "ok" | "failed";
  return w;
}

function deliveryRow(orgId: string, d: WebhookDelivery): typeof s.webhookDeliveries.$inferInsert {
  return {
    orgId,
    id: d.id,
    webhookId: d.webhookId,
    eventId: d.eventId,
    eventSeq: d.eventSeq,
    action: d.action,
    attempt: d.attempt,
    status: d.status,
    httpStatus: d.httpStatus ?? null,
    error: d.error ?? null,
    durationMs: d.durationMs,
    createdAt: toMs(d.createdAt),
  };
}

function deliveryFrom(r: typeof s.webhookDeliveries.$inferSelect): WebhookDelivery {
  const d: WebhookDelivery = {
    id: r.id,
    webhookId: r.webhookId,
    eventId: r.eventId,
    eventSeq: r.eventSeq,
    action: r.action,
    attempt: r.attempt,
    status: r.status as "ok" | "failed",
    durationMs: r.durationMs,
    createdAt: toIso(r.createdAt),
  };
  if (r.httpStatus !== null) d.httpStatus = r.httpStatus;
  if (r.error !== null) d.error = r.error;
  return d;
}

/**
 * The one deliberate cross-org read (decision 62): the ids of orgs with an active webhook, so
 * the deliverer knows whose jobs to run. It returns org ids only; everything else it does then
 * goes through `forOrg`.
 */
export async function orgsWithActiveWebhooks(db: Database): Promise<string[]> {
  const orm = (await internalsOf(db).orm()) as unknown as Q;
  const rows = await orm
    .selectDistinct({ orgId: s.webhooks.orgId })
    .from(s.webhooks)
    .where(eq(s.webhooks.status, "active"))
    .orderBy(asc(s.webhooks.orgId));
  return rows.map((r) => r.orgId);
}

function jobFrom(r: typeof s.jobs.$inferSelect): Job {
  const job: Job = {
    id: r.id,
    type: r.type,
    payload: JSON.parse(r.payload),
    status: r.status as Job["status"],
    runAt: toIso(r.runAt),
    attempts: r.attempts,
  };
  if (r.lockedBy) job.lockedBy = r.lockedBy;
  if (r.lastError) job.lastError = r.lastError;
  return job;
}
