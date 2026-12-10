// quillpath's tables on flect db (libsql/SQLite). Rules (architecture §3):
//
// - `org_id` on every table, first column of every primary key, unique key and
//   index. Ids are prefixed text, globally unique, but always looked up with
//   their org. Foreign keys are composite (org_id, id), so a row cannot point
//   at another tenant's row.
// - Timestamps are integer milliseconds since the epoch, UTC. JSON is text.
//   Booleans are 0/1. No enums: CHECK constraints instead.
// - `*_key` columns hold `normalise()`d text for sorting, filtering and search.
// - Orgs, users, memberships and API keys live in the baseworks org and iam
//   services. Here an org id and a user id are opaque strings.
//
// Migrations are generated from this file with drizzle-kit
// (`pnpm --filter @quillpath/db db:generate`); hand-written SQL that drizzle
// cannot express (triggers) lives in custom migrations next to them.

import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const orgId = () => text("org_id").notNull();
const ms = (name: string) => integer(name);
const created = () => integer("created_at").notNull();
const updated = () => integer("updated_at").notNull();
const bool = (name: string) => integer(name, { mode: "boolean" });

export const companies = sqliteTable(
  "companies",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    domain: text("domain"),
    website: text("website"),
    taxId: text("tax_id"),
    country: text("country"),
    address: text("address"),
    archivedAt: ms("archived_at"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    index("companies_org_domain").on(t.orgId, t.domain),
    index("companies_org_name").on(t.orgId, t.nameKey),
  ],
);

export const people = sqliteTable(
  "people",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    companyId: text("company_id"),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    email: text("email"),
    emailKey: text("email_key"),
    phone: text("phone"),
    role: text("role"),
    archivedAt: ms("archived_at"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    foreignKey({
      columns: [t.orgId, t.companyId],
      foreignColumns: [companies.orgId, companies.id],
    }),
    index("people_org_email").on(t.orgId, t.emailKey),
    index("people_org_company").on(t.orgId, t.companyId),
  ],
);

export const deals = sqliteTable(
  "deals",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    title: text("title").notNull(),
    titleKey: text("title_key").notNull(),
    companyId: text("company_id"),
    primaryPersonId: text("primary_person_id"),
    /** The company and contact in the contact directory (decision 76); no foreign key. */
    companyRef: text("company_ref"),
    personRef: text("person_ref"),
    /** A baseworks user id. */
    ownerId: text("owner_id"),
    stage: text("stage").notNull(),
    /** Null when the deal is lost. */
    ball: text("ball"),
    nextStep: text("next_step"),
    nextStepKey: text("next_step_key"),
    valueMinor: integer("value_minor"),
    currency: text("currency"),
    source: text("source"),
    waitingSince: ms("waiting_since").notNull(),
    lastContactAt: ms("last_contact_at"),
    archivedAt: ms("archived_at"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    foreignKey({
      columns: [t.orgId, t.companyId],
      foreignColumns: [companies.orgId, companies.id],
    }),
    foreignKey({
      columns: [t.orgId, t.primaryPersonId],
      foreignColumns: [people.orgId, people.id],
    }),
    check("deals_stage", sql`${t.stage} in ('new','talking','proposal','won','lost')`),
    check("deals_ball", sql`${t.ball} is null or ${t.ball} in ('mine','theirs','done')`),
    check("deals_value", sql`(${t.valueMinor} is null) = (${t.currency} is null)`),
    index("deals_org_owner_ball").on(t.orgId, t.ownerId, t.ball),
    index("deals_org_stage").on(t.orgId, t.stage),
    index("deals_org_company").on(t.orgId, t.companyId),
    index("deals_org_person").on(t.orgId, t.primaryPersonId),
    index("deals_org_company_ref").on(t.orgId, t.companyRef),
    index("deals_org_person_ref").on(t.orgId, t.personRef),
    index("deals_org_waiting").on(t.orgId, t.waitingSince),
  ],
);

export const interactions = sqliteTable(
  "interactions",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    dealId: text("deal_id"),
    /** Whose mailbox it came from, or who wrote the note. */
    userId: text("user_id"),
    type: text("type").notNull(),
    direction: text("direction"),
    occurredAt: ms("occurred_at").notNull(),
    /** A meeting's length in minutes (decision 77). */
    durationMin: integer("duration_min"),
    /** Short; never a full message body (invariant 8). */
    summary: text("summary").notNull(),
    /** Provider pointer, e.g. gmail:msg_..., unique per org: ingestion is idempotent by it. */
    sourceRef: text("source_ref"),
    shared: bool("shared").notNull().default(true),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    foreignKey({ columns: [t.orgId, t.dealId], foreignColumns: [deals.orgId, deals.id] }),
    check("interactions_type", sql`${t.type} in ('email','meeting','note','system')`),
    check("interactions_direction", sql`${t.direction} is null or ${t.direction} in ('in','out')`),
    uniqueIndex("interactions_org_source_ref").on(t.orgId, t.sourceRef),
    index("interactions_org_deal_time").on(t.orgId, t.dealId, t.occurredAt),
    index("interactions_org_type_time").on(t.orgId, t.type, t.occurredAt),
  ],
);

export const commitments = sqliteTable(
  "commitments",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    dealId: text("deal_id").notNull(),
    who: text("who").notNull(),
    text: text("text").notNull(),
    /** A calendar date, YYYY-MM-DD. */
    dueOn: text("due_on"),
    status: text("status").notNull().default("open"),
    sourceRef: text("source_ref"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    foreignKey({ columns: [t.orgId, t.dealId], foreignColumns: [deals.orgId, deals.id] }),
    check("commitments_who", sql`${t.who} in ('us','them')`),
    check("commitments_status", sql`${t.status} in ('open','kept','dropped')`),
    index("commitments_org_deal").on(t.orgId, t.dealId),
  ],
);

export const meetings = sqliteTable(
  "meetings",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    dealId: text("deal_id").notNull(),
    startsAt: ms("starts_at").notNull(),
    durationMin: integer("duration_min").notNull().default(30),
    calendarEventRef: text("calendar_event_ref"),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    foreignKey({ columns: [t.orgId, t.dealId], foreignColumns: [deals.orgId, deals.id] }),
    uniqueIndex("meetings_org_calendar_ref").on(t.orgId, t.calendarEventRef),
    index("meetings_org_deal_time").on(t.orgId, t.dealId, t.startsAt),
  ],
);

export const fieldMeta = sqliteTable(
  "field_meta",
  {
    orgId: orgId(),
    entityId: text("entity_id").notNull(),
    field: text("field").notNull(),
    source: text("source").notNull(),
    confidence: real("confidence"),
    sourceRef: text("source_ref"),
    /** One sentence: why does it say this? */
    reason: text("reason"),
    locked: bool("locked").notNull().default(false),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.entityId, t.field] }),
    check("field_meta_source", sql`${t.source} in ('user','api','mcp','system')`),
  ],
);

export const suggestions = sqliteTable(
  "suggestions",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    dealId: text("deal_id"),
    userId: text("user_id").notNull(),
    raisedBy: text("raised_by"),
    type: text("type").notNull(),
    /** JSON. */
    payload: text("payload").notNull(),
    /** JSON array. */
    evidence: text("evidence").notNull().default("[]"),
    confidence: real("confidence").notNull(),
    status: text("status").notNull().default("open"),
    edited: bool("edited").notNull().default(false),
    createdAt: created(),
    actedAt: ms("acted_at"),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    foreignKey({ columns: [t.orgId, t.dealId], foreignColumns: [deals.orgId, deals.id] }),
    check(
      "suggestions_type",
      sql`${t.type} in ('follow_up','stale_proposal','meeting_brief','question','confirm_deal')`,
    ),
    check("suggestions_status", sql`${t.status} in ('open','accepted','snoozed','dismissed')`),
    index("suggestions_org_user_status").on(t.orgId, t.userId, t.status),
    index("suggestions_org_deal").on(t.orgId, t.dealId),
  ],
);

export const mergeCandidates = sqliteTable(
  "merge_candidates",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    entityA: text("entity_a").notNull(),
    entityB: text("entity_b").notNull(),
    confidence: real("confidence").notNull(),
    reason: text("reason"),
    status: text("status").notNull().default("open"),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    check("merge_candidates_status", sql`${t.status} in ('open','merged','rejected')`),
    uniqueIndex("merge_candidates_org_pair").on(t.orgId, t.entityA, t.entityB),
  ],
);

/**
 * The event log. Append-only: triggers refuse deletes and any update other than
 * setting `undone_by` once. `seq` is per org, assigned inside the write
 * transaction, and is what the change feed pages by.
 */
export const events = sqliteTable(
  "events",
  {
    orgId: orgId(),
    seq: integer("seq").notNull(),
    id: text("id").notNull(),
    commandId: text("command_id").notNull(),
    /** The user, key, MCP client or job that acted. */
    actor: text("actor"),
    actorType: text("actor_type").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    /** JSON snapshot, or null. */
    before: text("before"),
    after: text("after"),
    undoneBy: text("undone_by"),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.seq] }),
    check("events_actor_type", sql`${t.actorType} in ('user','api_key','mcp','system')`),
    uniqueIndex("events_org_id").on(t.orgId, t.id),
    index("events_org_command").on(t.orgId, t.commandId),
    index("events_org_entity").on(t.orgId, t.entityId, t.seq),
  ],
);

export const externalIds = sqliteTable(
  "external_ids",
  {
    orgId: orgId(),
    system: text("system").notNull(),
    entityType: text("entity_type").notNull(),
    externalId: text("external_id").notNull(),
    entityId: text("entity_id").notNull(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.system, t.entityType, t.externalId] }),
    check("external_ids_entity_type", sql`${t.entityType} in ('company','person','deal')`),
    index("external_ids_org_entity").on(t.orgId, t.entityId),
  ],
);

export const idRedirects = sqliteTable(
  "id_redirects",
  {
    orgId: orgId(),
    oldId: text("old_id").notNull(),
    newId: text("new_id").notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.oldId] })],
);

export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    orgId: orgId(),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    /** JSON: the command's result, returned on replay. */
    result: text("result").notNull(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.key] }),
    index("idempotency_keys_org_created").on(t.orgId, t.createdAt),
  ],
);

/** Background work, claimed with an atomic update (architecture §3 rule 7). */
export const jobs = sqliteTable(
  "jobs",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    type: text("type").notNull(),
    /** JSON. Validated by the worker against the job type's schema. */
    payload: text("payload").notNull().default("{}"),
    status: text("status").notNull().default("queued"),
    runAt: ms("run_at").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lockedBy: text("locked_by"),
    lockedUntil: ms("locked_until"),
    lastError: text("last_error"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    check("jobs_status", sql`${t.status} in ('queued','running','done','failed')`),
    index("jobs_org_status_run_at").on(t.orgId, t.status, t.runAt),
  ],
);

/**
 * Outgoing webhooks (B6). `secret` is the HMAC signing key quillpath generated and showed
 * once; it never leaves this table except into a signature. `cursor` is the last event
 * sequence scheduled for delivery.
 */
export const webhooks = sqliteTable(
  "webhooks",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    url: text("url").notNull(),
    secret: text("secret").notNull(),
    /** JSON array of action patterns; empty means every event. */
    events: text("events").notNull().default("[]"),
    description: text("description"),
    status: text("status").notNull().default("active"),
    disabledReason: text("disabled_reason"),
    failureCount: integer("failure_count").notNull().default(0),
    cursor: integer("cursor").notNull().default(0),
    lastDeliveryAt: ms("last_delivery_at"),
    lastStatus: text("last_status"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    check("webhooks_status", sql`${t.status} in ('active','disabled')`),
    check(
      "webhooks_disabled_reason",
      sql`${t.disabledReason} is null or ${t.disabledReason} in ('manual','failures')`,
    ),
    index("webhooks_org_status").on(t.orgId, t.status),
  ],
);

/** The delivery log: one row per attempt, the newest 100 per webhook kept. */
export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    orgId: orgId(),
    id: text("id").notNull(),
    webhookId: text("webhook_id").notNull(),
    eventId: text("event_id"),
    eventSeq: integer("event_seq"),
    action: text("action").notNull(),
    attempt: integer("attempt").notNull(),
    status: text("status").notNull(),
    httpStatus: integer("http_status"),
    error: text("error"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    foreignKey({
      columns: [t.orgId, t.webhookId],
      foreignColumns: [webhooks.orgId, webhooks.id],
    }).onDelete("cascade"),
    check("webhook_deliveries_status", sql`${t.status} in ('ok','failed')`),
    index("webhook_deliveries_org_webhook").on(t.orgId, t.webhookId, t.createdAt),
  ],
);

/**
 * A person's private calendar feed (.ics): one per person per org. Only the token's sha-256 is
 * kept; the feed's address carries the org id and the token.
 */
export const calendarFeeds = sqliteTable(
  "calendar_feeds",
  {
    orgId: orgId(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.userId] }),
    uniqueIndex("calendar_feeds_org_token").on(t.orgId, t.tokenHash),
  ],
);

/** Every table, for the leak test and the schema checks. */
export const TABLES = {
  companies,
  people,
  deals,
  interactions,
  commitments,
  meetings,
  field_meta: fieldMeta,
  suggestions,
  merge_candidates: mergeCandidates,
  events,
  external_ids: externalIds,
  id_redirects: idRedirects,
  idempotency_keys: idempotencyKeys,
  jobs,
  webhooks,
  webhook_deliveries: webhookDeliveries,
  calendar_feeds: calendarFeeds,
} as const;
