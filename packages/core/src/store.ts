// The port the service layer writes and reads through. One store is one
// tenant: `packages/db` builds it with `forOrg(db, orgId)` over SQLite, and
// `memory-store.ts` builds it in memory for the web mock and unit tests. The
// services never see an org id after they have opened the store, so they cannot
// query across tenants.

import type { SortTuple } from "./list.js";
import type {
  Company,
  Deal,
  DomainEvent,
  FieldMeta,
  Interaction,
  Person,
  Stage,
  Suggestion,
  Webhook,
  WebhookDelivery,
} from "./types.js";
import type { DealSortKey, DealSummary } from "./views.js";

export interface Records {
  deal: Deal;
  company: Company;
  person: Person;
  interaction: Interaction;
  suggestion: Suggestion;
}
export type RecordKind = keyof Records;

export type NewEvent = Omit<DomainEvent, "seq" | "undoneBy">;

export interface DealQuerySpec {
  /** Scope "mine": only deals this user owns. */
  ownerId?: string;
  stage?: Stage;
  /** Normalised (see `normalise`), non-empty. Substring of title, company, contact or next step. */
  text?: string;
  /**
   * With `text`: a deal also matches when its `companyRef` or `personRef` is one of these (the
   * contact directory's records whose names matched, decision 76).
   */
  refs?: readonly string[];
  sort: DealSortKey;
  dir: "asc" | "desc";
  /** Rows strictly after this position in the requested order. */
  after?: SortTuple;
  /** Rows strictly before this position; the last `limit` of them. */
  before?: SortTuple;
  limit: number;
}

export interface DealQueryResult {
  /** In the requested order. */
  rows: DealSummary[];
  /** Matching rows, ignoring the cursor. */
  total: number;
  /** Matching rows ordered before the first returned row. */
  offset: number;
  /** More rows exist beyond the page in the direction of travel. */
  more: boolean;
}

export interface SearchResult {
  deals: DealSummary[];
  /** People with a live deal they are the primary contact of. */
  people: { person: Person; deal: DealSummary }[];
}

export interface ExternalIdRef {
  entityType: "company" | "person" | "deal";
  entityId: string;
  system: string;
  externalId: string;
}

export interface IdempotencyRecord {
  key: string;
  /** Hash of the operation and its validated input; a reused key with another request is a conflict. */
  requestHash: string;
  result: unknown;
  createdAt: string;
}

/** A webhook with what only the store and the deliverer see. */
export interface WebhookRow extends Webhook {
  /** The HMAC signing secret; never in an event, a log or a read view. */
  secret: string;
  /** The last event sequence scheduled for delivery. */
  cursor: number;
}

export interface Job {
  id: string;
  type: string;
  payload: unknown;
  status: "queued" | "running" | "done" | "failed";
  runAt: string;
  attempts: number;
  lockedBy?: string;
  lastError?: string;
}

/** Background work in the org's jobs table, claimed with an atomic update (architecture §3 rule 7). */
export interface JobQueue {
  enqueue(job: { type: string; payload?: unknown; runAt?: string }): Promise<string>;
  /** Atomically takes the next due job (or one whose lease ran out), of the given types if any. */
  claim(
    workerId: string,
    leaseMs: number,
    now?: Date,
    types?: readonly string[],
  ): Promise<Job | undefined>;
  complete(id: string): Promise<void>;
  /** With `retryAt` the job is queued again for then; without, it is failed for good. */
  fail(id: string, error: string, retryAt?: string): Promise<void>;
  list(status?: Job["status"]): Promise<Job[]>;
}

export interface WebhookStore {
  /** Oldest first. */
  list(): Promise<WebhookRow[]>;
  get(id: string): Promise<WebhookRow | undefined>;
  put(row: WebhookRow): Promise<void>;
  /** Removes the webhook and its delivery log. */
  remove(id: string): Promise<void>;
  addDelivery(d: WebhookDelivery): Promise<void>;
  /** Newest first. */
  deliveries(webhookId: string, limit: number): Promise<WebhookDelivery[]>;
  /** Keeps the newest `keep` deliveries of a webhook. */
  pruneDeliveries(webhookId: string, keep: number): Promise<void>;
}

export interface OrgStore {
  readonly orgId: string;

  /** Runs `fn` atomically. Every write of a command goes through the `tx` it is given. */
  transaction<T>(fn: (tx: OrgStore) => Promise<T>): Promise<T>;

  // Records. Rows are domain shapes; archived rows are returned, callers decide.
  get<K extends RecordKind>(kind: K, id: string): Promise<Records[K] | undefined>;
  put<K extends RecordKind>(kind: K, row: Records[K]): Promise<void>;
  remove(kind: RecordKind, id: string): Promise<void>;

  fieldMeta(entityIds: readonly string[]): Promise<FieldMeta[]>;
  putFieldMeta(meta: FieldMeta): Promise<void>;
  removeFieldMeta(entityId: string, field: string): Promise<void>;

  // Reads for the screens. Archived deals are never included.
  dealSummary(id: string): Promise<DealSummary | undefined>;
  queryDeals(spec: DealQuerySpec): Promise<DealQueryResult>;
  stageCounts(ownerId?: string): Promise<Record<Stage, number>>;
  /** Deals with a ball, Done ones only if the ball moved there at or after `doneSince`; longest waiting first. */
  deskDeals(ownerId: string | undefined, doneSince: string): Promise<DealSummary[]>;
  /** Per owner, live deals in Mine. */
  mineCounts(): Promise<Map<string, number>>;
  /** Distinct owners of live deals, sorted: the users the org's records reference. */
  ownerIds(): Promise<string[]>;
  /** `terms` are normalised words; every term must match (as a prefix or substring). Empty lists all. */
  search(terms: readonly string[], limit: number): Promise<SearchResult>;
  interactionsForDeal(dealId: string): Promise<Interaction[]>;
  /** The interaction ingested from this source (`mail:<message-id>`), if any (decision 83). */
  interactionBySourceRef(sourceRef: string): Promise<Interaction | undefined>;
  /** Live deals whose company or contact is one of these directory ids, newest activity first. */
  dealsForRefs(refs: readonly string[]): Promise<DealSummary[]>;
  /** Meetings of live deals starting in [from, to), earliest first (decision 77). */
  meetingsBetween(from: string, to: string): Promise<Interaction[]>;
  suggestions(filter: {
    userId?: string;
    raisedBy?: string;
    dealId?: string;
    status?: Suggestion["status"];
  }): Promise<Suggestion[]>;

  // The event log. Append-only apart from `undoneBy`.
  appendEvents(events: readonly NewEvent[]): Promise<DomainEvent[]>;
  eventsForCommand(commandId: string): Promise<DomainEvent[]>;
  eventsForEntity(entityId: string): Promise<DomainEvent[]>;
  /** Events with `seq` greater than `seq`, ascending. */
  eventsSince(seq: number, limit: number): Promise<DomainEvent[]>;
  /** The highest `seq` in this org, 0 when the log is empty. */
  lastSeq(): Promise<number>;
  markUndone(commandId: string, undoneBy: string): Promise<void>;

  findExternalId(
    entityType: ExternalIdRef["entityType"],
    system: string,
    externalId: string,
  ): Promise<string | undefined>;
  putExternalId(ref: ExternalIdRef): Promise<void>;
  externalIdsFor(entityId: string): Promise<ExternalIdRef[]>;
  /** Where a merged-away id points now. */
  resolveRedirect(id: string): Promise<string | undefined>;

  getIdempotency(key: string): Promise<IdempotencyRecord | undefined>;
  putIdempotency(record: IdempotencyRecord): Promise<void>;

  readonly webhooks: WebhookStore;
  readonly jobs: JobQueue;
}

/** Opens the store for a tenant. The API passes `(orgId) => forOrg(db, orgId)`. */
export type StoreOpener = (orgId: string) => OrgStore;
