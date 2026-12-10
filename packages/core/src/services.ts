// The service layer: every read and write the web app, REST, MCP and workers
// perform (invariant 6). Each call takes a context { orgId, actor } and an
// input that is parsed against a schema from `schemas.ts`.
//
// Writes are commands. A command runs in one store transaction: it changes
// records, records one event per changed record under a shared command id
// (invariant 5, decision 28), locks the fields a person, the API or MCP set
// (invariant 2), and, given an idempotency key, stores its result so a replay
// returns it without writing again.

import { z } from "zod";
import {
  applyDealPatch,
  byWaiting,
  deskPile,
  filterSystemPatch,
  lockOnHumanEdit,
  metaSource,
  startOfWeek,
  type DealPatch,
} from "./deal-rules.js";
import { conflict, invalid, notFound, ServiceError } from "./errors.js";
import { newId } from "./ids.js";
import { STAGES, decodeCursor, encodeCursor, sortTuple } from "./list.js";
import { applyRecordPatch, dealPatchAction, type RecordPatch } from "./record-rules.js";
import {
  DEFAULT_PAGE_SIZE,
  actOnSuggestionInput,
  addNoteInput,
  createWebhookInput,
  updateWebhookInput,
  webhookDeliveriesInput,
  webhookIdInput,
  assignOwnerInput,
  companyIdInput,
  createDealInput,
  dealIdInput,
  deskInput,
  eventsSinceInput,
  idempotencyKeySchema,
  listDealsInput,
  logContactInput,
  scheduleMeetingInput,
  listMeetingsInput,
  ingestMessageInput,
  updateMeetingInput,
  cancelMeetingInput,
  lookupExternalInput,
  moveBallInput,
  parse,
  personIdInput,
  raiseSuggestionInput,
  searchInput,
  undoInput,
  updateDealInput,
  upsertCompaniesInput,
  upsertDealsInput,
  upsertPeopleInput,
  type ExternalRef,
  type Provenance,
} from "./schemas.js";
import type {
  Job,
  NewEvent,
  OrgStore,
  RecordKind,
  Records,
  StoreOpener,
  WebhookRow,
} from "./store.js";
import {
  DEFAULT_WEBHOOK_POLICY,
  WEBHOOK_JOB,
  backoffAfter,
  eventMatches,
  newWebhookSecret,
  signWebhook,
  webhookEventView,
  webhookView,
  type WebhookPolicy,
  type WebhookSender,
  type WebhookUrlCheck,
} from "./webhooks.js";
import { normalise, searchTerms } from "./text.js";
import type {
  Ball,
  Company,
  Deal,
  DomainEvent,
  EventEntity,
  FieldMeta,
  Interaction,
  Person,
  ServiceContext,
  Stage,
  Suggestion,
  Teammate,
  Webhook,
  WebhookDelivery,
} from "./types.js";
import type {
  CompanyDetail,
  DealDetail,
  DealList,
  DealSummary,
  MeetingView,
  Desk,
  LookupResult,
  MutationResult,
  PersonDetail,
  RecordDetail,
  SearchHit,
  SuggestionView,
  TimelineEntry,
} from "./views.js";

/**
 * The workspace's members. Lives in the baseworks org service; the mock serves its seed.
 *
 * Services ask `member` whenever they need to know whether one user may own a deal or decide a
 * suggestion (decision 59): every caller can answer that. `list` is null when the caller cannot
 * enumerate the members (an org-owned API key in realm mode); core then lists the users the
 * org's records reference, each checked with `member`.
 */
export interface TeammateDirectory {
  list(orgId: string): Promise<Teammate[] | null>;
  /** The user as a teammate when they are a member of the org now, else null. */
  member(orgId: string, userId: string): Promise<Teammate | null>;
  /** The member with this email address, for mail routing (decision 83); null when none. */
  byEmail?(orgId: string, email: string): Promise<Teammate | null>;
}

/** A directory over a full member list (dev team, mock seed, tests). */
export function listDirectory(list: (orgId: string) => Promise<Teammate[]>): TeammateDirectory {
  return {
    list,
    member: async (orgId, userId) => (await list(orgId)).find((t) => t.id === userId) ?? null,
    byEmail: async (orgId, email) =>
      (await list(orgId)).find((t) => t.email?.toLowerCase() === email.toLowerCase()) ?? null,
  };
}

/**
 * A company or person in the realm's contact directory (customers-service), in quillpath's field
 * names (decision 76). quillpath keeps no copy: deals hold the ids (`companyRef`, `personRef`)
 * and every read asks the directory.
 */
export interface DirectoryParty {
  id: string;
  kind: "company" | "person";
  name: string;
  website?: string;
  domain?: string;
  taxId?: string;
  country?: string;
  address?: string;
  email?: string;
  phone?: string;
  /** Fields a person locked there, in quillpath's names. */
  locked: string[];
  /** A person's companies there, with their title at each. */
  companies?: { id: string; name: string; title?: string }[];
}

export type PartyFields = Partial<
  Record<
    "name" | "website" | "domain" | "taxId" | "country" | "address" | "email" | "phone",
    string
  >
>;

export interface ContactDirectory {
  /** The parties for these ids; an id left out is archived or unknown there. */
  get(ids: readonly string[]): Promise<DirectoryParty[]>;
  search(text: string, kind?: "company" | "person", limit?: number): Promise<DirectoryParty[]>;
  create(
    kind: "company" | "person",
    fields: PartyFields & { name: string },
  ): Promise<DirectoryParty>;
  /**
   * Changes fields (null clears where the directory can). `lock` are fields a person just set:
   * they are unlocked for this write and locked after it. Answers the fields it left alone.
   */
  update(
    id: string,
    kind: "company" | "person",
    patch: Partial<Record<keyof PartyFields, string | null>>,
    lock: readonly string[],
    /** Undo: fields to unlock (and leave unlocked) before this write. */
    options?: { unlock?: readonly string[] },
  ): Promise<{ party: DirectoryParty; skipped: string[] }>;
  /** Archives a party (undo of a command that created it). */
  archive?(id: string): Promise<void>;
  /** Links a person to a company with a title, or retitles the link they have. */
  link(personId: string, companyId: string, title?: string): Promise<void>;
  /** The party another system's id names, if the directory keeps it. */
  byExternal?(kind: "company" | "person", ref: ExternalRef): Promise<DirectoryParty | undefined>;
}

export interface ServiceDeps {
  open: StoreOpener;
  /** Companies and people live in the contact directory; without it they are the store's own. */
  contacts?: ContactDirectory;
  directory: TeammateDirectory;
  webhooks?: {
    /** Refuses URLs (https outside dev, private addresses). Without it any http(s) URL passes. */
    check?: WebhookUrlCheck;
    /** Needed only to run deliveries. */
    send?: WebhookSender;
    policy?: Partial<WebhookPolicy>;
  };
  now?: () => Date;
  /**
   * Called with a command's events once its transaction has committed (never for a command
   * that failed). For listeners outside core; a throw is caught and logged, never undoing it.
   */
  onCommit?: (events: readonly DomainEvent[]) => void;
}

export interface WebhookRun {
  scheduled: number;
  delivered: number;
  failed: number;
  disabled: string[];
}

const deliveryPayload = z.object({
  webhookId: z.string(),
  seq: z.number().int().positive().optional(),
  ping: z.literal(true).optional(),
});

export interface WriteOptions {
  /** A client-chosen key; a replay with the same request returns the first result. */
  idempotencyKey?: string;
}

export interface UpsertItemResult {
  external: ExternalRef;
  id: string;
  created: boolean;
  /** Locked fields a system write left alone. */
  skipped: string[];
}

export interface UpsertResult extends MutationResult {
  items: UpsertItemResult[];
}

/** What ingesting one mail message did (decision 83). */
export interface MailResult extends Omit<MutationResult, "commandId"> {
  /** The command that recorded the message; null for a duplicate, which writes nothing. */
  commandId: string | null;
  duplicate: boolean;
  interactionId: string;
  /** How the message found its deal. */
  matched: "thread" | "tag" | "contact" | "none" | "duplicate";
  /** A question raised for a person when no deal was found. */
  suggestionId?: string;
}

export interface EventPage {
  events: DomainEvent[];
  /** Pass as `since` next time. Equal to the input when nothing is new. */
  next: number;
  /** The newest sequence in the log: a client starts following the feed from here. */
  head: number;
}

const MAX_SUGGESTIONS = 5;
const SEARCH_LIMIT = 50;
const NO_TITLE = "—";

const contextSchema = z.object({
  orgId: z.string().min(1).max(128),
  actor: z.object({
    id: z.string().min(1).max(128),
    type: z.enum(["user", "api_key", "mcp", "system"]),
  }),
  undoAny: z.boolean().optional(),
});

/** Stable JSON: object keys sorted, so equal inputs hash equally. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** What the event log says about a key: never the secret. */

/** Collects one command's writes and their events. */
class Writer {
  readonly events: NewEvent[] = [];
  readonly tx: OrgStore;
  readonly ctx: ServiceContext;
  readonly commandId: string;
  readonly at: Date;

  constructor(tx: OrgStore, ctx: ServiceContext, commandId: string, at: Date) {
    this.tx = tx;
    this.ctx = ctx;
    this.commandId = commandId;
    this.at = at;
  }

  get iso(): string {
    return this.at.toISOString();
  }

  private event(
    entityType: EventEntity,
    entityId: string,
    action: string,
    before: unknown,
    after: unknown,
  ) {
    this.events.push({
      id: newId("event"),
      actorId: this.ctx.actor.id,
      actorType: this.ctx.actor.type,
      entityType,
      entityId,
      action,
      before: clone(before) ?? null,
      after: clone(after) ?? null,
      commandId: this.commandId,
      createdAt: this.iso,
    });
  }

  async put<K extends RecordKind>(kind: K, row: Records[K], action: string): Promise<void> {
    const before = (await this.tx.get(kind, row.id)) ?? null;
    await this.tx.put(kind, row);
    this.event(kind, row.id, action, before, row);
  }

  async remove(kind: RecordKind, id: string, action: string): Promise<void> {
    const before = await this.tx.get(kind, id);
    if (!before) return;
    await this.tx.remove(kind, id);
    this.event(kind, id, action, before, null);
  }

  async meta(entityId: string): Promise<Map<string, FieldMeta>> {
    const rows = await this.tx.fieldMeta([entityId]);
    return new Map(rows.map((m) => [m.field, m]));
  }

  async putMeta(meta: FieldMeta, action: string): Promise<void> {
    const before = (await this.meta(meta.entityId)).get(meta.field) ?? null;
    if (before && stableJson(before) === stableJson(meta)) return;
    await this.tx.putFieldMeta(meta);
    this.event("field_meta", meta.entityId, action, before, meta);
  }

  async removeMeta(entityId: string, field: string, action: string): Promise<void> {
    const before = (await this.meta(entityId)).get(field);
    if (!before) return;
    await this.tx.removeFieldMeta(entityId, field);
    this.event("field_meta", entityId, action, before, null);
  }

  /** An event about something that is not one of the store's records (keys, webhooks). */
  log(entityType: EventEntity, entityId: string, action: string, before: unknown, after: unknown) {
    this.event(entityType, entityId, action, before, after);
  }

  /** An event that changes no record, e.g. "confirmed still alive". */
  note(entityType: EventEntity, entityId: string, action: string): void {
    this.event(entityType, entityId, action, null, null);
  }
}

export function createServices(deps: ServiceDeps) {
  const now = deps.now ?? (() => new Date());

  const policy: WebhookPolicy = { ...DEFAULT_WEBHOOK_POLICY, ...deps.webhooks?.policy };

  async function checkUrl(url: string): Promise<void> {
    const reason = await deps.webhooks?.check?.(url);
    if (reason)
      throw new ServiceError("invalid", `Webhook URL refused: ${reason}`, [
        { path: "url", message: reason },
      ]);
  }

  async function liveWebhook(store: OrgStore, id: string): Promise<WebhookRow> {
    const row = await store.webhooks.get(id);
    if (!row) throw notFound(`Webhook ${id}`);
    return row;
  }

  /** One claimed delivery job: send, then log the attempt and retry, give up or disable. */
  async function deliver(
    ctx: ServiceContext,
    store: OrgStore,
    send: WebhookSender,
    job: Job,
    run: WebhookRun,
  ): Promise<void> {
    const parsed = deliveryPayload.safeParse(job.payload);
    if (!parsed.success) return store.jobs.fail(job.id, "Bad payload");
    const { webhookId, seq } = parsed.data;
    const hook = await store.webhooks.get(webhookId);
    if (!hook || hook.status !== "active") return store.jobs.complete(job.id);
    const event = seq ? (await store.eventsSince(seq - 1, 1))[0] : undefined;
    if (seq && event?.seq !== seq) return store.jobs.complete(job.id);
    const sentAt = now();
    const body = JSON.stringify(
      event
        ? { type: "event", webhookId, orgId: ctx.orgId, event }
        : { type: "ping", webhookId, orgId: ctx.orgId, sentAt: sentAt.toISOString() },
    );
    const t = Math.floor(sentAt.getTime() / 1000);
    const action = event?.action ?? "ping";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "quillpath-webhooks/1",
      "Quillpath-Signature": `t=${t},v1=${await signWebhook(hook.secret, t, body)}`,
      "Quillpath-Timestamp": String(t),
      "Quillpath-Delivery": job.id,
      "Quillpath-Event": action,
    };
    if (event) headers["Quillpath-Event-Id"] = event.id;

    const started = Date.now();
    let httpStatus: number | undefined;
    let error: string | undefined;
    try {
      httpStatus = (await send.send({ url: hook.url, headers, body })).status;
      if (httpStatus < 200 || httpStatus > 299) error = `HTTP ${httpStatus}`;
    } catch (e) {
      error = ((e as Error).message || "Network error").slice(0, 200);
    }
    const durationMs = Date.now() - started;
    const ok = error === undefined;

    await command(ctx, "webhookDelivery", { jobId: job.id }, undefined, async (w) => {
      const current = await w.tx.webhooks.get(webhookId);
      if (!current) return w.tx.jobs.complete(job.id).then(() => ({}));
      const attempt: WebhookDelivery = {
        id: newId("delivery"),
        webhookId,
        eventId: event?.id ?? null,
        eventSeq: event?.seq ?? null,
        action,
        attempt: job.attempts,
        status: ok ? "ok" : "failed",
        durationMs,
        createdAt: w.iso,
      };
      if (httpStatus !== undefined) attempt.httpStatus = httpStatus;
      if (error !== undefined) attempt.error = error;
      await w.tx.webhooks.addDelivery(attempt);
      await w.tx.webhooks.pruneDeliveries(webhookId, policy.keepDeliveries);
      const next: WebhookRow = {
        ...current,
        lastDeliveryAt: w.iso,
        lastStatus: ok ? "ok" : "failed",
        failureCount: ok ? 0 : current.failureCount + 1,
      };
      if (ok) {
        run.delivered += 1;
        await w.tx.jobs.complete(job.id);
      } else {
        run.failed += 1;
        if (next.status === "active" && next.failureCount >= policy.disableAfter) {
          next.status = "disabled";
          next.disabledReason = "failures";
          next.updatedAt = w.iso;
          run.disabled.push(webhookId);
          w.log(
            "webhook",
            webhookId,
            "webhook.disabled",
            webhookEventView(current),
            webhookEventView(next),
          );
          await w.tx.jobs.fail(job.id, error ?? "failed");
        } else if (job.attempts < policy.maxAttempts) {
          const retryAt = new Date(now().getTime() + backoffAfter(policy, job.attempts));
          await w.tx.jobs.fail(job.id, error ?? "failed", retryAt.toISOString());
        } else await w.tx.jobs.fail(job.id, error ?? "failed");
      }
      await w.tx.webhooks.put(next);
      return {};
    });
  }

  function open(ctxInput: ServiceContext): { ctx: ServiceContext; store: OrgStore } {
    const ctx = parse(contextSchema, ctxInput);
    const store = deps.open(ctx.orgId);
    if (store.orgId !== ctx.orgId)
      throw new ServiceError("forbidden", "Store opened for another org");
    return { ctx, store };
  }

  /**
   * The members this caller can know: the full list when the directory gives one, otherwise
   * the owners of the org's live deals that are still members (decision 59).
   */
  async function teammates(ctx: ServiceContext, store: OrgStore): Promise<Teammate[]> {
    const all = await deps.directory.list(ctx.orgId);
    if (all) return all;
    const found = await Promise.all(
      (await store.ownerIds()).map((id) => deps.directory.member(ctx.orgId, id)),
    );
    return found
      .filter((t): t is Teammate => t !== null)
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  }

  async function assertTeammate(ctx: ServiceContext, userId: string): Promise<void> {
    if (!(await deps.directory.member(ctx.orgId, userId)))
      throw invalid(`${userId} is not a member of this workspace`);
  }

  // ---- commands ---------------------------------------------------------------

  async function command<R extends MutationResult>(
    ctxInput: ServiceContext,
    operation: string,
    input: unknown,
    options: WriteOptions | undefined,
    body: (w: Writer) => Promise<Omit<R, "commandId">>,
  ): Promise<R> {
    const { ctx, store } = open(ctxInput);
    const key = options?.idempotencyKey
      ? parse(idempotencyKeySchema, options.idempotencyKey)
      : undefined;
    const requestHash = key ? await sha256(`${operation}\n${stableJson(input)}`) : "";
    let committed: readonly DomainEvent[] = [];
    const outcome = await store.transaction(async (tx) => {
      if (key) {
        const seen = await tx.getIdempotency(key);
        if (seen) {
          if (seen.requestHash !== requestHash)
            throw conflict(`Idempotency key ${key} was used for a different request`);
          return seen.result as R;
        }
      }
      const w = new Writer(tx, ctx, newId("command"), now());
      const out = await body(w);
      const result = { ...out, commandId: w.commandId } as R;
      if (w.events.length) committed = await tx.appendEvents(w.events);
      if (key) await tx.putIdempotency({ key, requestHash, result, createdAt: w.iso });
      return result;
    });
    if (committed.length && deps.onCommit) {
      try {
        deps.onCommit(committed);
      } catch (e) {
        console.warn(`core: onCommit listener failed (${(e as Error).name})`);
      }
    }
    return outcome;
  }

  // ---- the contact directory (decision 76) -------------------------------------

  function companyOfParty(p: DirectoryParty): Company {
    const c: Company = { id: p.id, name: p.name };
    for (const k of ["domain", "website", "taxId", "country", "address"] as const)
      if (p[k]) c[k] = p[k];
    return c;
  }

  function personOfParty(p: DirectoryParty, companyRef: string | undefined): Person {
    const out: Person = { id: p.id, name: p.name };
    if (p.email) out.email = p.email;
    if (p.phone) out.phone = p.phone;
    const at = p.companies?.find((c) => c.id === companyRef) ?? p.companies?.[0];
    if (at) {
      out.companyId = at.id;
      if (at.title) out.role = at.title;
    }
    return out;
  }

  const lockMeta = (p: DirectoryParty): FieldMeta[] =>
    p.locked.map((field) => ({ entityId: p.id, field, source: metaSource("user"), locked: true }));

  /** The directory's parties for these ids; none when it cannot answer (a key, for now). */
  async function parties(ids: (string | undefined)[]): Promise<Map<string, DirectoryParty>> {
    const want = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!deps.contacts || !want.length) return new Map();
    const found = await deps.contacts.get(want).catch(() => [] as DirectoryParty[]);
    return new Map(found.map((p) => [p.id, p]));
  }

  /** Fills company and contact names from the directory for deals that point there. */
  async function withNames<T extends DealSummary>(rows: T[]): Promise<T[]> {
    if (!deps.contacts) return rows;
    const found = await parties(rows.flatMap((d) => [d.companyRef, d.personRef]));
    for (const d of rows) {
      const c = d.companyRef ? found.get(d.companyRef) : undefined;
      const p = d.personRef ? found.get(d.personRef) : undefined;
      if (c) d.companyName = c.name;
      if (p) d.contactName = p.name;
    }
    return rows;
  }

  function directory(): ContactDirectory {
    if (!deps.contacts) throw invalid("There is no contact directory here");
    return deps.contacts;
  }

  /**
   * The fields an edit locks in the directory: a person's only. The directory's locks are a
   * person's (agents and keys respect them but do not set them); quillpath's own deal fields
   * keep their own lock rule (lockOnHumanEdit).
   */
  const locksFor = (w: Writer, fields: string[]) => (w.ctx.actor.type === "user" ? fields : []);

  /** A party as an event snapshot: its fields and locks (not its links). */
  const partySnap = (p: DirectoryParty): DirectoryParty => {
    const rest = { ...p };
    delete rest.companies;
    return rest;
  };
  /** Directory writes go in the command's events, so the feed shows them and undo reverses them. */
  const logParty = (
    w: Writer,
    action: "created" | "updated",
    before: DirectoryParty | undefined,
    after: DirectoryParty,
  ) => {
    const b = before ? partySnap(before) : null;
    const a = partySnap(after);
    if (b && stableJson(b) === stableJson(a)) return;
    w.log(after.kind, after.id, `${after.kind}.${action}`, b, a);
  };

  function partyPatch(
    patch: Record<string, unknown>,
  ): Partial<Record<keyof PartyFields, string | null>> {
    const out: Partial<Record<keyof PartyFields, string | null>> = {};
    for (const k of [
      "name",
      "website",
      "domain",
      "taxId",
      "country",
      "address",
      "email",
      "phone",
    ] as const)
      if (k in patch && patch[k] !== undefined) out[k] = (patch[k] as string | null) ?? null;
    return out;
  }

  const notWithDirectory = () =>
    new ServiceError(
      "unavailable",
      "Companies and people live in the contact directory here; this call does not reach it yet",
    );

  /** updateDeal's company and contact in directory mode: pick, create, change, link. */
  async function editDirectoryParties(
    w: Writer,
    id: string,
    data: {
      company?: Record<string, unknown> | undefined;
      person?: Record<string, unknown> | undefined;
      companyDirectoryId?: string | null | undefined;
      personDirectoryId?: string | null | undefined;
    },
    skipped: string[],
  ): Promise<void> {
    const dir = directory();
    const deal = await liveDeal(w.tx, id);
    const next: Deal = { ...deal };
    const picked = await parties([
      data.companyDirectoryId ?? undefined,
      data.personDirectoryId ?? undefined,
    ]);
    if (data.companyDirectoryId !== undefined) {
      if (data.companyDirectoryId === null) {
        delete next.companyRef;
        delete next.companyId;
      } else {
        const c = picked.get(data.companyDirectoryId);
        if (!c || c.kind !== "company") throw invalid(`Unknown company ${data.companyDirectoryId}`);
        next.companyRef = c.id;
        delete next.companyId; // an older company of quillpath's own gives way
      }
    }
    if (data.personDirectoryId !== undefined) {
      if (data.personDirectoryId === null) {
        delete next.personRef;
        delete next.primaryPersonId;
      } else {
        const p = picked.get(data.personDirectoryId);
        if (!p || p.kind !== "person") throw invalid(`Unknown person ${data.personDirectoryId}`);
        next.personRef = p.id;
        delete next.primaryPersonId;
        // A contact with no company works at the deal's.
        if (next.companyRef && !p.companies?.length) await dir.link(p.id, next.companyRef);
      }
    }
    if (data.company) {
      const patch = partyPatch(data.company);
      if (next.companyRef) {
        const before = (await parties([next.companyRef])).get(next.companyRef);
        const r = await dir.update(
          next.companyRef,
          "company",
          patch,
          locksFor(w, Object.keys(patch)),
        );
        logParty(w, "updated", before, r.party);
        skipped.push(...r.skipped.map((f) => `company.${f}`));
      } else {
        const fields = Object.fromEntries(
          Object.entries(patch).filter(([, v]) => typeof v === "string" && v),
        ) as PartyFields;
        const created = await dir.create("company", {
          ...fields,
          name: fields.name ?? (deal.title || NO_TITLE),
        });
        logParty(w, "created", undefined, created);
        next.companyRef = created.id;
      }
    }
    if (data.person) {
      const { role, ...rest } = data.person as { role?: string | null };
      const patch = partyPatch(rest);
      if (next.personRef) {
        if (Object.keys(patch).length) {
          const before = (await parties([next.personRef])).get(next.personRef);
          const r = await dir.update(
            next.personRef,
            "person",
            patch,
            locksFor(w, Object.keys(patch)),
          );
          logParty(w, "updated", before, r.party);
          skipped.push(...r.skipped.map((f) => `person.${f}`));
        }
      } else {
        const fields = Object.fromEntries(
          Object.entries(patch).filter(([, v]) => typeof v === "string" && v),
        ) as PartyFields;
        const created = await dir.create("person", { ...fields, name: fields.name ?? NO_TITLE });
        logParty(w, "created", undefined, created);
        next.personRef = created.id;
        if (next.companyRef) await dir.link(created.id, next.companyRef, role ?? undefined);
      }
      if (role && next.personRef && next.companyRef)
        await dir.link(next.personRef, next.companyRef, role);
    }
    if (stableJson(next) !== stableJson(deal)) await w.put("deal", next, "deal.updated");
  }

  /** Search with the directory: deals by title here, by company or contact name there. */
  async function directorySearch(store: OrgStore, q: string | undefined): Promise<SearchHit[]> {
    const text = normalise(q);
    const found = text
      ? await deps.contacts!.search(q!.trim(), undefined, 100).catch(() => [])
      : [];
    const result = await store.queryDeals({
      sort: "title",
      dir: "asc",
      limit: SEARCH_LIMIT,
      ...(text ? { text } : {}),
      ...(found.length ? { refs: found.map((p) => p.id) } : {}),
    });
    const deals = await withNames(result.rows);
    const hits: SearchHit[] = deals.map((d) => {
      const hit: SearchHit = { kind: "deal", dealId: d.id, label: d.title, stage: d.stage };
      if (d.contactName) hit.sub = d.contactName;
      return hit;
    });
    const people = new Set(found.filter((p) => p.kind === "person").map((p) => p.id));
    for (const d of deals)
      if (d.personRef && people.has(d.personRef) && d.contactName) {
        hits.push({
          kind: "person",
          dealId: d.id,
          label: d.contactName,
          sub: d.title,
          stage: d.stage,
        });
        people.delete(d.personRef);
      }
    return hits;
  }

  async function directoryDetail<K extends "company" | "person">(
    kind: K,
    input: unknown,
  ): Promise<RecordDetail<Records[K]>> {
    const { id } = parse(z.object({ id: z.string().trim().min(1).max(128) }), input);
    const p = (await parties([id])).get(id);
    if (!p || p.kind !== kind) throw notFound(`${kind === "company" ? "Company" : "Person"} ${id}`);
    const row = (
      kind === "company" ? companyOfParty(p) : personOfParty(p, undefined)
    ) as Records[K];
    return { ...row, fieldMeta: lockMeta(p), externalIds: [] };
  }

  async function liveDeal(tx: OrgStore, id: string): Promise<Deal> {
    const deal = await tx.get("deal", id);
    if (!deal || deal.archivedAt) throw notFound(`Deal ${id}`);
    return deal;
  }

  /** Field meta for the fields a write changed: locks for people, API and MCP; provenance for system writes. */
  async function recordFieldWrites(
    w: Writer,
    entityId: string,
    fields: readonly string[],
    provenance?: Provenance,
  ): Promise<void> {
    if (w.ctx.actor.type !== "system") {
      for (const meta of lockOnHumanEdit(entityId, fields, w.ctx.actor.type))
        await w.putMeta(meta, "field.locked");
      return;
    }
    if (!provenance) return;
    for (const field of fields) {
      const meta: FieldMeta = { entityId, field, source: metaSource("system"), locked: false };
      if (provenance.confidence !== undefined) meta.confidence = provenance.confidence;
      if (provenance.sourceRef !== undefined) meta.sourceRef = provenance.sourceRef;
      if (provenance.reason !== undefined) meta.reason = provenance.reason;
      await w.putMeta(meta, "field.provenance");
    }
  }

  /** For a system write: the part of the patch it may apply, and the locked fields it skips. */
  async function allowedPatch<P extends object>(
    w: Writer,
    entityId: string | undefined,
    patch: P,
  ): Promise<{ allowed: Partial<P>; skipped: string[] }> {
    if (w.ctx.actor.type !== "system" || !entityId) return { allowed: patch, skipped: [] };
    const meta = await w.meta(entityId);
    return filterSystemPatch(patch, (field) => meta.get(field));
  }

  /** Every change to a deal's own fields: lock filter, rules, write, locks. */
  async function editDeal(
    w: Writer,
    id: string,
    patch: DealPatch,
    action: string,
    provenance?: Provenance,
  ): Promise<{ changed: string[]; skipped: string[] }> {
    const before = await liveDeal(w.tx, id);
    const { allowed, skipped } = await allowedPatch(w, id, patch);
    if (allowed.ownerId) await assertTeammate(w.ctx, allowed.ownerId);
    const { deal, changed } = applyDealPatch(before, allowed, w.at);
    if (changed.length === 0) return { changed, skipped };
    await w.put("deal", deal, action);
    await recordFieldWrites(w, id, changed, provenance);
    return { changed, skipped };
  }

  async function editRecord<K extends "company" | "person">(
    w: Writer,
    kind: K,
    current: Records[K] | undefined,
    create: () => Records[K],
    patch: RecordPatch,
    provenance?: Provenance,
  ): Promise<{ row: Records[K]; created: boolean; skipped: string[] }> {
    const { allowed, skipped } = await allowedPatch(w, current?.id, patch);
    const { row, changed } = applyRecordPatch<Records[K]>(current ?? create(), allowed);
    if (changed.length || !current) {
      await w.put(kind, row, `${kind}.${current ? "updated" : "created"}`);
      await recordFieldWrites(w, row.id, changed, provenance);
    }
    return { row, created: !current, skipped };
  }

  // ---- reads ------------------------------------------------------------------

  async function timeline(
    ctx: ServiceContext,
    store: OrgStore,
    dealId: string,
  ): Promise<TimelineEntry[]> {
    const events = (await store.eventsForEntity(dealId)).filter(
      (e) => e.entityType === "deal" && e.action.startsWith("deal.") && !e.undoneBy,
    );
    const all = await deps.directory.list(ctx.orgId);
    const names = new Map((all ?? []).map((t) => [t.id, t.name]));
    if (!all) {
      // A caller that cannot list members names the people who acted one by one.
      const people = new Set(events.filter((e) => e.actorType === "user").map((e) => e.actorId));
      for (const id of people) {
        const t = id ? await deps.directory.member(ctx.orgId, id) : null;
        if (t) names.set(t.id, t.name);
      }
    }
    const entries: TimelineEntry[] = [];
    for (const i of await store.interactionsForDeal(dealId))
      entries.push({ kind: "interaction", id: i.id, at: i.occurredAt, interaction: i });
    for (const e of events) {
      const entry: TimelineEntry = { kind: "event", id: e.id, at: e.createdAt, event: e };
      const name = e.actorId ? names.get(e.actorId) : undefined;
      if (name) entry.actorName = name;
      entries.push(entry);
    }
    return entries.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  }

  async function recordDetail<K extends "company" | "person">(
    store: OrgStore,
    kind: K,
    id: string,
  ): Promise<RecordDetail<Records[K]>> {
    let row = await store.get(kind, id);
    if (!row) {
      const moved = await store.resolveRedirect(id);
      if (moved) row = await store.get(kind, moved);
    }
    if (!row) throw notFound(`${kind === "company" ? "Company" : "Person"} ${id}`);
    const externalIds = (await store.externalIdsFor(row.id))
      .filter((r) => r.entityType === kind)
      .map((r) => ({ system: r.system, externalId: r.externalId }));
    return { ...row, fieldMeta: await store.fieldMeta([row.id]), externalIds };
  }

  /**
   * Reverses one directory write: archives what the command created; puts back the fields it
   * changed (clearing what was empty before), and the locks as they were.
   */
  async function undoParty(w: Writer, e: DomainEvent): Promise<void> {
    const dir = directory();
    const kind = e.entityType as "company" | "person";
    const before = e.before as DirectoryParty | null;
    const after = e.after as DirectoryParty | null;
    if (!before) {
      if (!dir.archive)
        throw conflict(`The contact directory cannot remove ${kind} ${e.entityId} here`);
      // A company or person this command created is archived only while no live deal points
      // at it (decision 35: the directory is shared).
      if ((await w.tx.dealsForRefs([e.entityId])).length)
        throw conflict(`${kind} ${e.entityId} is used by other deals; it stays`);
      await dir.archive(e.entityId);
      return;
    }
    if (!after) return;
    const fields = [
      "name",
      "website",
      "domain",
      "taxId",
      "country",
      "address",
      "email",
      "phone",
    ] as const;
    const patch: Partial<Record<keyof PartyFields, string | null>> = {};
    for (const f of fields)
      if ((before[f] ?? null) !== (after[f] ?? null)) patch[f] = before[f] ?? null;
    const wasLocked = new Set(before.locked);
    const restored = Object.keys(patch);
    const relock = restored.filter((f) => wasLocked.has(f));
    const unlock = [
      ...new Set([...after.locked.filter((f) => !wasLocked.has(f)), ...restored]),
    ].filter((f) => !relock.includes(f));
    if (!restored.length && !unlock.length) return;
    // Locks are a person's in the directory (decision 86): an agent's or key's undo puts the
    // values back where nobody locked them since, and leaves locks alone.
    if (w.ctx.actor.type !== "user") {
      if (restored.length) await dir.update(e.entityId, kind, patch, []);
      return;
    }
    await dir.update(e.entityId, kind, patch, relock, { unlock });
  }

  /** The directory's party for another system's id; refused where the directory has no lookup. */
  async function directoryByExternal(
    kind: "company" | "person",
    ref: ExternalRef,
  ): Promise<DirectoryParty | undefined> {
    const dir = directory();
    if (!dir.byExternal) throw notWithDirectory();
    const p = await dir.byExternal(kind, ref);
    return p && p.kind === kind ? p : undefined;
  }

  /** A company or person ref: the store's own row, or with the directory, its party's id. */
  async function resolveRef(
    tx: OrgStore,
    kind: "company" | "person",
    ref: { id: string } | { external: ExternalRef } | undefined,
  ): Promise<string | undefined> {
    if (!ref) return undefined;
    if (deps.contacts) {
      const p =
        "id" in ref
          ? (await parties([ref.id])).get(ref.id)
          : await directoryByExternal(kind, ref.external);
      const label = "id" in ref ? ref.id : `${ref.external.system}:${ref.external.id}`;
      if (!p || p.kind !== kind) throw invalid(`Unknown ${kind} ${label}`);
      return p.id;
    }
    if ("id" in ref) {
      const row = await tx.get(kind, ref.id);
      if (!row) throw invalid(`Unknown ${kind} ${ref.id}`);
      return row.id;
    }
    const id = await tx.findExternalId(kind, ref.external.system, ref.external.id);
    if (!id) throw invalid(`Unknown ${kind} ${ref.external.system}:${ref.external.id}`);
    return id;
  }

  return {
    /** True when companies and people live in the contact directory (decision 76). */
    hasContactDirectory: Boolean(deps.contacts),

    // ---- reads ----------------------------------------------------------------

    /** Every member, or for a caller that cannot list them, the members deals reference. */
    async listTeammates(ctxInput: ServiceContext): Promise<Teammate[]> {
      const { ctx, store } = open(ctxInput);
      return teammates(ctx, store);
    },

    /** One user as a teammate if they are a member, else null. */
    async getTeammate(ctxInput: ServiceContext, userId: string): Promise<Teammate | null> {
      const { ctx } = open(ctxInput);
      return deps.directory.member(ctx.orgId, userId);
    },

    /** The three piles, longest-waiting first, and the delegate targets. */
    async getDesk(ctxInput: ServiceContext, input: unknown): Promise<Desk> {
      const { ctx, store } = open(ctxInput);
      const { scope } = parse(deskInput, input);
      const at = now();
      const rows = await store.deskDeals(
        scope === "mine" ? ctx.actor.id : undefined,
        startOfWeek(at).toISOString(),
      );
      const piles: Record<Ball, DealSummary[]> = { mine: [], theirs: [], done: [] };
      for (const d of (await withNames([...rows])).sort(byWaiting)) {
        const pile = deskPile(d, at);
        if (pile) piles[pile].push(d);
      }
      const counts = await store.mineCounts();
      return {
        piles,
        teammates: (await teammates(ctx, store)).map((teammate) => ({
          teammate,
          mineCount: counts.get(teammate.id) ?? 0,
        })),
      };
    },

    async listDeals(ctxInput: ServiceContext, input: unknown): Promise<DealList> {
      const { ctx, store } = open(ctxInput);
      const query = parse(listDealsInput, input);
      const sort = query.sort ?? "stage";
      const dir = query.dir ?? "asc";
      const limit = query.limit ?? DEFAULT_PAGE_SIZE;
      const ownerId = query.scope === "mine" ? ctx.actor.id : undefined;
      const position = query.cursor ? decodeCursor(query.cursor, sort, dir) : {};
      const text = normalise(query.q);
      // With the directory, names that match are found there and their deals here.
      const refs =
        text && deps.contacts
          ? (await deps.contacts.search(query.q!.trim(), undefined, 100).catch(() => [])).map(
              (p) => p.id,
            )
          : [];
      const spec = {
        sort,
        dir,
        limit,
        ...(ownerId ? { ownerId } : {}),
        ...(query.stage ? { stage: query.stage } : {}),
        ...(text ? { text } : {}),
        ...(refs.length ? { refs } : {}),
        ...position,
      };
      const result = await store.queryDeals(spec);
      await withNames(result.rows);
      const counts = await store.stageCounts(ownerId);
      const stageCounts = { all: 0 } as DealList["stageCounts"];
      for (const s of STAGES) {
        stageCounts[s] = counts[s] ?? 0;
        stageCounts.all += stageCounts[s];
      }
      const page: DealList = {
        items: result.rows,
        total: result.total,
        offset: result.offset,
        stageCounts,
      };
      const first = result.rows[0];
      const last = result.rows[result.rows.length - 1];
      const goingBack = Boolean(position.before);
      if (last && (goingBack || result.more))
        page.nextCursor = encodeCursor({ s: sort, d: dir, w: "a", t: sortTuple(last, sort, dir) });
      if (first && (goingBack ? result.more : result.offset > 0))
        page.prevCursor = encodeCursor({ s: sort, d: dir, w: "b", t: sortTuple(first, sort, dir) });
      return page;
    },

    async getDeal(ctxInput: ServiceContext, input: unknown): Promise<DealDetail> {
      const { ctx, store } = open(ctxInput);
      let { id } = parse(dealIdInput, input);
      let summary = await store.dealSummary(id);
      if (!summary) {
        const moved = await store.resolveRedirect(id);
        if (moved) {
          id = moved;
          summary = await store.dealSummary(id);
        }
      }
      if (!summary) throw notFound(`Deal ${id}`);
      const detail: DealDetail = {
        ...summary,
        fieldMeta: [],
        timeline: await timeline(ctx, store, id),
      };
      const company = summary.companyId ? await store.get("company", summary.companyId) : undefined;
      const person = summary.primaryPersonId
        ? await store.get("person", summary.primaryPersonId)
        : undefined;
      if (company) detail.company = company;
      if (person) detail.person = person;
      const ids = [id, summary.companyId, summary.primaryPersonId].filter((x): x is string =>
        Boolean(x),
      );
      detail.fieldMeta = await store.fieldMeta(ids);
      if (summary.companyRef || summary.personRef) {
        const found = await parties([summary.companyRef, summary.personRef]);
        const c = summary.companyRef ? found.get(summary.companyRef) : undefined;
        const p = summary.personRef ? found.get(summary.personRef) : undefined;
        if (c) {
          detail.company = companyOfParty(c);
          detail.companyName = c.name;
          detail.fieldMeta.push(...lockMeta(c));
        }
        if (p) {
          detail.person = personOfParty(p, summary.companyRef);
          detail.contactName = p.name;
          detail.fieldMeta.push(...lockMeta(p));
        }
      }
      const brief = (await store.suggestions({ dealId: id })).find(
        (s) => s.type === "meeting_brief",
      )?.payload.brief;
      if (brief) detail.brief = [...brief];
      return detail;
    },

    /** Deals (by title, company, contact) and people (by name, email) with a live deal. */
    async search(ctxInput: ServiceContext, input: unknown): Promise<SearchHit[]> {
      const { store } = open(ctxInput);
      const { q } = parse(searchInput, input);
      if (deps.contacts) return directorySearch(store, q);
      const { deals, people } = await store.search(searchTerms(q), SEARCH_LIMIT);
      const hits: SearchHit[] = deals.map((d) => {
        const hit: SearchHit = { kind: "deal", dealId: d.id, label: d.title, stage: d.stage };
        if (d.contactName) hit.sub = d.contactName;
        return hit;
      });
      for (const { person, deal } of people)
        hits.push({
          kind: "person",
          dealId: deal.id,
          label: person.name,
          sub: deal.title,
          stage: deal.stage,
        });
      return hits;
    },

    /**
     * The caller's open suggestions, most confident first: for a person the ones they decide (the
     * Today strip), for an agent or a key the ones it raised.
     */
    async listSuggestions(ctxInput: ServiceContext): Promise<SuggestionView[]> {
      const { ctx, store } = open(ctxInput);
      const out: SuggestionView[] = [];
      const mine =
        ctx.actor.type === "user" ? { userId: ctx.actor.id } : { raisedBy: ctx.actor.id };
      for (const s of await store.suggestions({ ...mine, status: "open" })) {
        const deal = s.dealId ? await store.get("deal", s.dealId) : undefined;
        if (s.dealId && (!deal || deal.archivedAt)) continue;
        const view: SuggestionView = { ...s };
        if (deal) view.dealTitle = deal.title;
        out.push(view);
      }
      return out.sort((a, b) => b.confidence - a.confidence).slice(0, MAX_SUGGESTIONS);
    },

    /** The change feed: events after `since`, oldest first. */
    async eventsSince(ctxInput: ServiceContext, input: unknown): Promise<EventPage> {
      const { store } = open(ctxInput);
      const { since, limit } = parse(eventsSinceInput, input);
      const events = await store.eventsSince(since, limit ?? 100);
      const head = await store.lastSeq();
      return { events, next: events.length ? events[events.length - 1]!.seq : since, head };
    },

    /** A company with its field meta and external ids. Archived companies are returned. */
    async getCompany(ctxInput: ServiceContext, input: unknown): Promise<CompanyDetail> {
      const { store } = open(ctxInput);
      if (deps.contacts) return directoryDetail("company", input);
      const { id } = parse(companyIdInput, input);
      return recordDetail(store, "company", id);
    },

    async getPerson(ctxInput: ServiceContext, input: unknown): Promise<PersonDetail> {
      const { store } = open(ctxInput);
      if (deps.contacts) return directoryDetail("person", input);
      const { id } = parse(personIdInput, input);
      return recordDetail(store, "person", id);
    },

    /** The record another system's id names, e.g. HubSpot company 123. */
    async lookupExternal(ctxInput: ServiceContext, input: unknown): Promise<LookupResult> {
      const { store } = open(ctxInput);
      const { entityType, system, externalId } = parse(lookupExternalInput, input);
      const missing = () => notFound(`${entityType} ${system}:${externalId}`);
      if (deps.contacts && entityType !== "deal") {
        const p = await directoryByExternal(entityType, { system, id: externalId });
        if (!p) throw missing();
        const record = entityType === "company" ? companyOfParty(p) : personOfParty(p, undefined);
        return { entityType, id: p.id, record } as LookupResult;
      }
      const id = await store.findExternalId(entityType, system, externalId);
      if (!id) throw missing();
      if (entityType === "deal") {
        const record = await store.dealSummary(id);
        if (!record) throw missing();
        return { entityType, id, record };
      }
      if (entityType === "company") {
        const record = await store.get("company", id);
        if (!record) throw missing();
        return { entityType, id, record };
      }
      const record = await store.get("person", id);
      if (!record) throw missing();
      return { entityType, id, record };
    },

    /** A live deal's interactions (mail, meetings, notes), newest first. */
    async listInteractions(ctxInput: ServiceContext, input: unknown): Promise<Interaction[]> {
      const { store } = open(ctxInput);
      const { id } = parse(dealIdInput, input);
      await liveDeal(store, id);
      return (await store.interactionsForDeal(id)).sort(
        (a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id),
      );
    },

    // ---- writes -----------------------------------------------------------------

    async createDeal(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(createDealInput, input);
      const ctx = parse(contextSchema, ctxInput);
      const ownerId = data.ownerId ?? (ctx.actor.type === "user" ? ctx.actor.id : undefined);
      if (ownerId) await assertTeammate(ctx, ownerId);
      return command<MutationResult>(ctx, "createDeal", data, options, async (w) => {
        const title = data.title.trim();
        const deal: Deal = {
          id: newId("deal"),
          title,
          stage: "new",
          ball: "mine",
          waitingSince: w.iso,
          lastContactAt: w.iso,
          createdAt: w.iso,
          source: "manual",
        };
        if (ownerId) deal.ownerId = ownerId;
        const companyName = data.companyName?.trim();
        const contactName = data.contactName?.trim();
        if (deps.contacts) {
          const dir = deps.contacts;
          if (companyName) {
            const company = await dir.create("company", { name: companyName });
            logParty(w, "created", undefined, company);
            deal.companyRef = company.id;
          }
          if (contactName) {
            const person = await dir.create("person", { name: contactName });
            logParty(w, "created", undefined, person);
            deal.personRef = person.id;
            if (deal.companyRef) await dir.link(deal.personRef, deal.companyRef);
          }
          await w.put("deal", deal, "deal.created");
          if (title) await recordFieldWrites(w, deal.id, ["title"]);
          return { dealId: deal.id };
        }
        if (companyName) {
          const company: Company = { id: newId("company"), name: companyName };
          await w.put("company", company, "company.created");
          deal.companyId = company.id;
        }
        if (contactName) {
          const person: Person = { id: newId("person"), name: contactName };
          if (deal.companyId) person.companyId = deal.companyId;
          await w.put("person", person, "person.created");
          deal.primaryPersonId = person.id;
        }
        await w.put("deal", deal, "deal.created");
        if (title) await recordFieldWrites(w, deal.id, ["title"]);
        return { dealId: deal.id };
      });
    },

    /** Deal fields plus its company and primary contact, created on first edit. */
    async updateDeal(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(updateDealInput, input);
      const {
        id,
        company: companyPatch,
        person: personPatch,
        companyDirectoryId,
        personDirectoryId,
        ...patch
      } = data;
      return command<MutationResult>(ctxInput, "updateDeal", data, options, async (w) => {
        const skipped: string[] = [];
        if (deps.contacts) {
          if (Object.keys(patch).length) {
            const r = await editDeal(w, id, patch, dealPatchAction(patch));
            skipped.push(...r.skipped);
          }
          await editDirectoryParties(
            w,
            id,
            { company: companyPatch, person: personPatch, companyDirectoryId, personDirectoryId },
            skipped,
          );
          return skipped.length ? { dealId: id, skipped } : { dealId: id };
        }
        if (companyDirectoryId !== undefined || personDirectoryId !== undefined)
          throw invalid("There is no contact directory here");
        if (Object.keys(patch).length) {
          const r = await editDeal(w, id, patch, dealPatchAction(patch));
          skipped.push(...r.skipped);
        }
        let deal = await liveDeal(w.tx, id);
        if (companyPatch) {
          const current = deal.companyId ? await w.tx.get("company", deal.companyId) : undefined;
          const r = await editRecord(
            w,
            "company",
            current,
            () => ({ id: newId("company"), name: deal.title || NO_TITLE }),
            companyPatch,
          );
          skipped.push(...r.skipped.map((f) => `company.${f}`));
          if (r.created) {
            deal = { ...deal, companyId: r.row.id };
            await w.put("deal", deal, "deal.updated");
          }
        }
        if (personPatch) {
          const current = deal.primaryPersonId
            ? await w.tx.get("person", deal.primaryPersonId)
            : undefined;
          const companyId = deal.companyId;
          const r = await editRecord(
            w,
            "person",
            current,
            () => ({ id: newId("person"), name: NO_TITLE, ...(companyId ? { companyId } : {}) }),
            personPatch,
          );
          skipped.push(...r.skipped.map((f) => `person.${f}`));
          if (r.created)
            await w.put("deal", { ...deal, primaryPersonId: r.row.id }, "deal.updated");
        }
        return skipped.length ? { dealId: id, skipped } : { dealId: id };
      });
    },

    async moveBall(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(moveBallInput, input);
      return command<MutationResult>(ctxInput, "moveBall", data, options, async (w) => {
        const { skipped } = await editDeal(w, data.id, { ball: data.ball }, "deal.ball_changed");
        return skipped.length ? { dealId: data.id, skipped } : { dealId: data.id };
      });
    },

    /** Owner and ball are independent (invariant 9): this never touches the ball. */
    async assignOwner(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(assignOwnerInput, input);
      return command<MutationResult>(ctxInput, "assignOwner", data, options, async (w) => {
        await assertTeammate(w.ctx, data.ownerId);
        const { skipped } = await editDeal(w, data.id, { ownerId: data.ownerId }, "deal.assigned");
        return skipped.length ? { dealId: data.id, skipped } : { dealId: data.id };
      });
    },

    async addNote(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(addNoteInput, input);
      return command<MutationResult>(ctxInput, "addNote", data, options, async (w) => {
        await liveDeal(w.tx, data.id);
        const note: Interaction = {
          id: newId("interaction"),
          dealId: data.id,
          type: "note",
          occurredAt: w.iso,
          summary: data.text,
          shared: true,
        };
        await w.put("interaction", note, "interaction.created");
        return { dealId: data.id };
      });
    },

    /**
     * A meeting on a deal (decision 77): a meeting interaction at that time, the next step set
     * and the sheet moved to Theirs, in one command (undo takes all of it back). Nothing is sent
     * and no calendar is written: the drawer offers the meeting as an .ics file or a Google
     * Calendar link for the person to add.
     */
    async scheduleMeeting(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(scheduleMeetingInput, input);
      return command<MutationResult>(ctxInput, "scheduleMeeting", data, options, async (w) => {
        const deal = await liveDeal(w.tx, data.id);
        const at = new Date(data.at).toISOString();
        const meeting: Interaction = {
          id: newId("interaction"),
          dealId: deal.id,
          type: "meeting",
          occurredAt: at,
          durationMin: data.durationMin ?? 30,
          summary: data.title ?? `Meeting: ${deal.title || NO_TITLE}`,
          shared: true,
        };
        await w.put("interaction", meeting, "interaction.created");
        await editDeal(
          w,
          deal.id,
          {
            ball: "theirs",
            nextStep: data.nextStep ?? `Meeting ${at.slice(0, 16).replace("T", " ")} UTC`,
          },
          "deal.meeting_scheduled",
        );
        return { dealId: deal.id, meetingId: meeting.id };
      });
    },

    /** Moves or renames a scheduled meeting (decision 78); the next step follows when given. */
    async updateMeeting(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(updateMeetingInput, input);
      return command<MutationResult>(ctxInput, "updateMeeting", data, options, async (w) => {
        const meeting = await w.tx.get("interaction", data.id);
        if (!meeting || meeting.type !== "meeting" || !meeting.dealId)
          throw notFound(`Meeting ${data.id}`);
        const deal = await liveDeal(w.tx, meeting.dealId);
        const next: Interaction = { ...meeting };
        if (data.at) next.occurredAt = new Date(data.at).toISOString();
        if (data.durationMin) next.durationMin = data.durationMin;
        if (data.title) next.summary = data.title;
        if (stableJson(next) !== stableJson(meeting))
          await w.put("interaction", next, "interaction.updated");
        if (data.nextStep && data.nextStep !== deal.nextStep)
          await editDeal(w, deal.id, { nextStep: data.nextStep }, "deal.meeting_moved");
        return { dealId: deal.id, meetingId: meeting.id };
      });
    },

    /** Takes a meeting off its deal; the next step and whose turn are left as they are. */
    async cancelMeeting(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(cancelMeetingInput, input);
      return command<MutationResult>(ctxInput, "cancelMeeting", data, options, async (w) => {
        const meeting = await w.tx.get("interaction", data.id);
        if (!meeting || meeting.type !== "meeting" || !meeting.dealId)
          throw notFound(`Meeting ${data.id}`);
        await liveDeal(w.tx, meeting.dealId);
        await w.remove("interaction", meeting.id, "interaction.removed");
        return { dealId: meeting.dealId };
      });
    },

    /** The meetings starting in [from, to), earliest first, with their deal's title and company. */
    async listMeetings(ctxInput: ServiceContext, input: unknown): Promise<MeetingView[]> {
      const { store } = open(ctxInput);
      const { from, to } = parse(listMeetingsInput, input);
      const meetings = await store.meetingsBetween(
        new Date(from).toISOString(),
        new Date(to).toISOString(),
      );
      const deals = new Map<string, DealSummary>();
      for (const m of meetings)
        if (m.dealId && !deals.has(m.dealId)) {
          const d = await store.dealSummary(m.dealId);
          if (d) deals.set(m.dealId, d);
        }
      await withNames([...deals.values()]);
      const out: MeetingView[] = [];
      for (const m of meetings) {
        const d = m.dealId ? deals.get(m.dealId) : undefined;
        if (!d) continue;
        const view: MeetingView = {
          id: m.id,
          dealId: d.id,
          dealTitle: d.title,
          at: m.occurredAt,
          durationMin: m.durationMin ?? 30,
          title: m.summary,
        };
        if (d.companyName) view.companyName = d.companyName;
        out.push(view);
      }
      return out;
    },

    /** "I spoke to them today." Not locked: mail sync keeps last contact current. */
    async logContact(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(logContactInput, input);
      return command<MutationResult>(ctxInput, "logContact", data, options, async (w) => {
        const deal = await liveDeal(w.tx, data.id);
        await w.put("deal", { ...deal, lastContactAt: w.iso }, "deal.contact_logged");
        return { dealId: data.id };
      });
    },

    /**
     * accept: the suggestion's main action; later: snooze; reject: its negative answer
     * (stale proposal: lost; new deal: not a deal; others: dismiss).
     * Nothing is sent from here: sending a follow-up is a separate, approved step (invariant 4).
     */
    async actOnSuggestion(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(actOnSuggestionInput, input);
      return command<MutationResult>(ctxInput, "actOnSuggestion", data, options, async (w) => {
        const s = await w.tx.get("suggestion", data.id);
        if (!s) throw notFound(`Suggestion ${data.id}`);
        if (s.status !== "open") throw conflict(`Suggestion ${data.id} is ${s.status}`);
        const next: Suggestion = {
          ...s,
          status:
            data.verb === "later" ? "snoozed" : data.verb === "reject" ? "dismissed" : "accepted",
          actedAt: w.iso,
        };
        const dealId = s.dealId;
        if (dealId && data.verb === "accept") {
          if (s.type === "follow_up") {
            if (data.draft !== undefined && data.draft !== s.payload.draft) {
              next.payload = { ...next.payload, draft: data.draft };
              next.edited = true;
            }
            await editDeal(w, dealId, { ball: "theirs" }, "deal.follow_up_sent");
          } else if (s.type === "stale_proposal") w.note("deal", dealId, "deal.confirmed_alive");
          else if (s.type === "confirm_deal") w.note("deal", dealId, "deal.confirmed");
        }
        if (dealId && data.verb === "reject") {
          if (s.type === "stale_proposal")
            await editDeal(w, dealId, { stage: "lost" }, "deal.stage_changed");
          else if (s.type === "confirm_deal")
            await w.put(
              "deal",
              { ...(await liveDeal(w.tx, dealId)), archivedAt: w.iso },
              "deal.archived",
            );
        }
        await w.put("suggestion", next, `suggestion.${next.status}`);
        return dealId ? { dealId } : {};
      });
    },

    /**
     * An agent raises a suggestion for a person to decide (invariant 4). It
     * changes no record and sends nothing; the person accepts, snoozes or
     * rejects it with `actOnSuggestion`.
     */
    async raiseSuggestion(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(raiseSuggestionInput, input);
      const ctx = parse(contextSchema, ctxInput);
      if (data.type !== "question" && !data.dealId)
        throw new ServiceError("invalid", `A ${data.type} suggestion needs a dealId`, [
          { path: "dealId", message: "Required for this type" },
        ]);
      if (data.type === "follow_up" && !data.draft)
        throw new ServiceError("invalid", "A follow_up suggestion needs a draft", [
          { path: "draft", message: "Required for follow_up" },
        ]);
      if (data.type === "meeting_brief" && !data.brief)
        throw new ServiceError("invalid", "A meeting_brief suggestion needs a brief", [
          { path: "brief", message: "Required for meeting_brief" },
        ]);
      return command<MutationResult & { suggestionId: string }>(
        ctx,
        "raiseSuggestion",
        data,
        options,
        async (w) => {
          const deal = data.dealId ? await liveDeal(w.tx, data.dealId) : undefined;
          const userId =
            data.userId ?? deal?.ownerId ?? (ctx.actor.type === "user" ? ctx.actor.id : undefined);
          if (!userId)
            throw new ServiceError("invalid", "Nobody to decide: give a userId", [
              { path: "userId", message: "Required when the deal has no owner" },
            ]);
          await assertTeammate(ctx, userId);
          const payload: Suggestion["payload"] = { summary: data.summary };
          if (data.draft !== undefined) payload.draft = data.draft;
          if (data.brief !== undefined) payload.brief = [...data.brief];
          const suggestion: Suggestion = {
            id: newId("suggestion"),
            userId,
            raisedBy: ctx.actor.id,
            type: data.type,
            payload,
            evidence: (data.evidence ?? []).map((e) =>
              e.sourceRef === undefined
                ? { label: e.label }
                : { label: e.label, sourceRef: e.sourceRef },
            ),
            confidence: data.confidence,
            status: "open",
            edited: false,
            createdAt: w.iso,
          };
          if (deal) suggestion.dealId = deal.id;
          await w.put("suggestion", suggestion, "suggestion.created");
          return deal
            ? { dealId: deal.id, suggestionId: suggestion.id }
            : { suggestionId: suggestion.id };
        },
      );
    },

    /**
     * One message from the organization's shared mailbox (decision 83). No model here: the
     * message is tied to a deal by its thread, by a deal tag in an address or the subject, or by
     * the outside person's address; whose turn it is follows who wrote. It is written as the
     * system (`mail`), so locked fields are left alone and nothing gets locked. A message seen
     * before (same Message-ID) changes nothing. The body is not stored: a short summary is.
     */
    async ingestMessage(
      ctxInput: ServiceContext,
      input: unknown,
      options?: WriteOptions,
    ): Promise<MailResult> {
      const data = parse(ingestMessageInput, input);
      const caller = parse(contextSchema, ctxInput);
      // Written as the mailbox, named after who handed it in (security review M5): the log says
      // `mail:<caller>`, so a forged message is traced to its sender.
      const ctx: ServiceContext = {
        orgId: caller.orgId,
        actor: { id: `mail:${caller.actor.id}`.slice(0, 128), type: "system" },
      };
      const { store } = open(ctx);
      const sourceRef = `mail:${data.messageId.replace(/^<|>$/g, "")}`;
      const seen = await store.interactionBySourceRef(sourceRef);
      if (seen)
        return {
          commandId: null,
          duplicate: true,
          interactionId: seen.id,
          matched: "duplicate",
          ...(seen.dealId ? { dealId: seen.dealId } : {}),
        };

      // Who on the message is one of us; everyone else is the other side.
      const everyone = [data.from, ...data.to, ...data.cc];
      const members = new Map<string, Teammate>();
      for (const a of everyone) {
        if (members.has(a.email)) continue;
        const m = await deps.directory.byEmail?.(ctx.orgId, a.email);
        if (m) members.set(a.email, m);
      }
      const outbound = members.has(data.from.email);
      const outside = everyone.filter((a) => !members.has(a.email)).map((a) => a.email);
      const involved = outbound
        ? members.get(data.from.email)
        : [...data.to, ...data.cc].map((a) => members.get(a.email)).find(Boolean);

      // Which deal: the thread, then a tag, then the outside person's own deal.
      let dealId: string | undefined;
      let matched: MailResult["matched"] = "none";
      for (const ref of [data.inReplyTo, ...(data.references ?? []).reverse()]) {
        if (!ref) continue;
        const prior = await store.interactionBySourceRef(`mail:${ref.replace(/^<|>$/g, "")}`);
        if (prior?.dealId) {
          dealId = prior.dealId;
          matched = "thread";
          break;
        }
      }
      if (!dealId) {
        const tag = [...everyone.map((a) => a.email), data.subject]
          .map((t) => /(?:\+|\[)(deal_[0-9a-f]{8,64})/i.exec(t)?.[1])
          .find(Boolean);
        if (tag && (await store.dealSummary(tag.toLowerCase()))) {
          dealId = tag.toLowerCase();
          matched = "tag";
        }
      }
      if (!dealId && deps.contacts && outside.length) {
        const refs: string[] = [];
        for (const email of outside.slice(0, 10)) {
          const found = await deps.contacts.search(email, "person", 5).catch(() => []);
          refs.push(...found.filter((p) => p.email?.toLowerCase() === email).map((p) => p.id));
        }
        const deals = refs.length ? await store.dealsForRefs(refs) : [];
        // One open deal with that person is the deal; several is a question for a person.
        if (deals.length === 1) {
          dealId = deals[0]!.id;
          matched = "contact";
        }
      }
      const deal = dealId ? await store.dealSummary(dealId) : undefined;

      const body = (data.text ?? "").replace(/\s+/g, " ").trim();
      const summary = [data.subject, body.slice(0, 160)].filter(Boolean).join(" — ").slice(0, 300);
      const at = new Date(data.date).toISOString();
      const r = await command<MutationResult & { interactionId: string; suggestionId?: string }>(
        ctx,
        "ingestMessage",
        data,
        options,
        async (w) => {
          const interaction: Interaction = {
            id: newId("interaction"),
            type: "email",
            direction: outbound ? "out" : "in",
            occurredAt: at,
            summary: summary || "(no subject)",
            sourceRef,
            shared: true,
          };
          if (deal) interaction.dealId = deal.id;
          await w.put("interaction", interaction, "interaction.created");
          if (deal) {
            // An older message than the last contact we know of (a backfill) is only recorded.
            const newest = !deal.lastContactAt || at >= deal.lastContactAt;
            if (!newest) return { dealId: deal.id, interactionId: interaction.id };
            // We wrote: their turn. They wrote: ours. A lost deal keeps no ball. A new message
            // is a new fact, so it moves the ball even where a person placed it by hand before;
            // the owner a person chose stays (the lock holds for it).
            const patch: DealPatch = { lastContactAt: at };
            if (deal.ball !== null) patch.ball = outbound ? "theirs" : "mine";
            if (!deal.ownerId && involved) patch.ownerId = involved.id;
            for (const field of ["ball", "lastContactAt"])
              await w.removeMeta(deal.id, field, "field.unlocked");
            await editDeal(w, deal.id, patch, "deal.mail_received", {
              sourceRef,
              reason: outbound ? "We wrote last" : "They wrote last",
            });
            return { dealId: deal.id, interactionId: interaction.id };
          }
          // No deal: ask the person on the message, if one of us is on it.
          if (!involved || outbound) return { interactionId: interaction.id };
          const suggestion: Suggestion = {
            id: newId("suggestion"),
            userId: involved.id,
            // Who handed the message in, as the log names them (security review M5).
            raisedBy: w.ctx.actor.id,
            type: "question",
            payload: {
              summary:
                `${data.from.name ?? data.from.email} wrote: “${data.subject || "(no subject)"}”. Is this a deal?`.slice(
                  0,
                  300,
                ),
            },
            evidence: [{ label: data.from.email, sourceRef }],
            confidence: 0.5,
            status: "open",
            edited: false,
            createdAt: w.iso,
          };
          await w.put("suggestion", suggestion, "suggestion.created");
          return { interactionId: interaction.id, suggestionId: suggestion.id };
        },
      );
      return { ...r, duplicate: false, matched };
    },

    /** Reverts a whole command by writing its `before` values as a new command (decision 28). */
    async undo(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(undoInput, input);
      return command<MutationResult>(ctxInput, "undo", data, options, async (w) => {
        const events = await w.tx.eventsForCommand(data.commandId);
        if (events.length === 0) throw notFound(`Command ${data.commandId}`);
        if (events.some((e) => e.undoneBy))
          throw conflict(`Command ${data.commandId} is already undone`);
        // Older logs hold API key events (keys are iam's now, decision 80): never undone.
        if (events.some((e) => e.entityType === "api_key" || e.entityType === "webhook"))
          throw conflict("API key and webhook changes cannot be undone; revoke or edit instead");
        // Who may undo whose command (security review 2026-11-14, M2): your own, always; another
        // actor's only as an admin person. An agent or key never takes back a person's change.
        const actor = w.ctx.actor;
        // A message the caller handed in (written as `mail:<caller>`) is theirs too.
        const own = events.every(
          (e) =>
            (e.actorId === actor.id && e.actorType === actor.type) ||
            (e.actorId === `mail:${actor.id}`.slice(0, 128) && e.actorType === "system"),
        );
        if (!own && !(w.ctx.undoAny && actor.type === "user"))
          throw new ServiceError(
            "forbidden",
            "You can undo only your own changes; an admin can undo anyone's",
          );
        for (const e of [...events].sort((a, b) => b.seq - a.seq)) {
          if (e.entityType === "field_meta") {
            const snap = (e.before ?? e.after) as FieldMeta | null;
            if (!snap) continue;
            if (e.before) await w.putMeta(e.before as FieldMeta, "undo");
            else await w.removeMeta(snap.entityId, snap.field, "undo");
            continue;
          }
          if (e.before === null && e.after === null) continue;
          if (deps.contacts && (e.entityType === "company" || e.entityType === "person")) {
            await undoParty(w, e);
            continue;
          }
          const kind = e.entityType as RecordKind;
          if (e.before) await w.put(kind, e.before as Records[typeof kind], "undo");
          else await w.remove(kind, e.entityId, "undo");
        }
        await w.tx.markUndone(data.commandId, w.commandId);
        // The deal the command touched: its own event, else the deal a note, meeting or
        // suggestion hangs off.
        const snapDeal = (e: DomainEvent) =>
          ((e.before ?? e.after) as { dealId?: unknown } | null)?.dealId;
        const dealId =
          events.find((e) => e.entityType === "deal")?.entityId ??
          events
            .filter((e) => e.entityType === "interaction" || e.entityType === "suggestion")
            .map(snapDeal)
            .find((d): d is string => typeof d === "string");
        return dealId ? { dealId } : {};
      });
    },

    // ---- webhooks -----------------------------------------------------------------

    async listWebhooks(ctxInput: ServiceContext): Promise<Webhook[]> {
      const { store } = open(ctxInput);
      return (await store.webhooks.list()).map(webhookView);
    },

    /**
     * Registers a webhook from now on (earlier events are not sent) with a new signing
     * secret, returned here only. Logs `webhook.created` without the secret; not idempotent.
     */
    async createWebhook(
      ctxInput: ServiceContext,
      input: unknown,
    ): Promise<MutationResult & { webhook: Webhook; secret: string }> {
      const { ctx } = open(ctxInput);
      const data = parse(createWebhookInput, input);
      await checkUrl(data.url);
      const secret = newWebhookSecret();
      let webhook: Webhook | undefined;
      const r = await command<MutationResult>(ctx, "createWebhook", data, undefined, async (w) => {
        const row: WebhookRow = {
          id: newId("webhook"),
          url: data.url,
          secret,
          events: [...new Set(data.events ?? [])],
          status: "active",
          failureCount: 0,
          // From the event after this command's own `webhook.created`: seq is max + 1 in the
          // same transaction (decision 32), and that event is this command's only one.
          cursor: (await w.tx.lastSeq()) + 1,
          createdAt: w.iso,
          updatedAt: w.iso,
        };
        if (data.description) row.description = data.description;
        await w.tx.webhooks.put(row);
        webhook = webhookView(row);
        w.log("webhook", row.id, "webhook.created", null, webhookEventView(row));
        return {};
      });
      return { ...r, webhook: webhook!, secret };
    },

    /** Changes the URL, filter or description, or turns it off or on (on: from now, failures reset). */
    async updateWebhook(
      ctxInput: ServiceContext,
      input: unknown,
      options?: WriteOptions,
    ): Promise<MutationResult & { webhook: Webhook }> {
      const data = parse(updateWebhookInput, input);
      if (data.url !== undefined) await checkUrl(data.url);
      let webhook: Webhook | undefined;
      const r = await command<MutationResult & { webhook: Webhook }>(
        ctxInput,
        "updateWebhook",
        data,
        options,
        async (w) => {
          const current = await liveWebhook(w.tx, data.id);
          const next: WebhookRow = { ...current, updatedAt: w.iso };
          if (data.url !== undefined) next.url = data.url;
          if (data.events !== undefined) next.events = [...new Set(data.events)];
          if (data.description === null) delete next.description;
          else if (data.description !== undefined) next.description = data.description;
          if (data.enabled === false && current.status === "active") {
            next.status = "disabled";
            next.disabledReason = "manual";
          }
          if (data.enabled === true && current.status === "disabled") {
            next.status = "active";
            delete next.disabledReason;
            next.failureCount = 0;
            // From after this command's own `webhook.updated` event (see createWebhook).
            next.cursor = (await w.tx.lastSeq()) + 1;
          }
          await w.tx.webhooks.put(next);
          webhook = webhookView(next);
          w.log(
            "webhook",
            next.id,
            "webhook.updated",
            webhookEventView(current),
            webhookEventView(next),
          );
          return { webhook };
        },
      );
      return { ...r, webhook: r.webhook ?? webhook! };
    },

    async deleteWebhook(
      ctxInput: ServiceContext,
      input: unknown,
      options?: WriteOptions,
    ): Promise<MutationResult> {
      const { id } = parse(webhookIdInput, input);
      return command<MutationResult>(ctxInput, "deleteWebhook", { id }, options, async (w) => {
        const current = await liveWebhook(w.tx, id);
        await w.tx.webhooks.remove(id);
        w.log("webhook", id, "webhook.deleted", webhookEventView(current), null);
        return {};
      });
    },

    /** The webhook's recent delivery attempts, newest first. */
    async listWebhookDeliveries(
      ctxInput: ServiceContext,
      input: unknown,
    ): Promise<WebhookDelivery[]> {
      const { store } = open(ctxInput);
      const { id, limit } = parse(webhookDeliveriesInput, input);
      await liveWebhook(store, id);
      return store.webhooks.deliveries(id, limit ?? 50);
    },

    /** Queues a signed `ping` to an active webhook; the next delivery run sends it. */
    async pingWebhook(
      ctxInput: ServiceContext,
      input: unknown,
    ): Promise<{ queued: true; jobId: string }> {
      const { store } = open(ctxInput);
      const { id } = parse(webhookIdInput, input);
      const hook = await liveWebhook(store, id);
      if (hook.status !== "active") throw invalid("Turn the webhook on before pinging it");
      const jobId = await store.jobs.enqueue({
        type: WEBHOOK_JOB,
        payload: { webhookId: id, ping: true },
        runAt: now().toISOString(),
      });
      return { queued: true, jobId };
    },

    /**
     * One delivery run for the org: schedules new matching events of each active webhook as
     * jobs (advancing its cursor), then sends due jobs, retrying with backoff and disabling a
     * webhook after `disableAfter` failed attempts in a row. Run with a system context.
     */
    async runWebhooks(
      ctxInput: ServiceContext,
      options: { workerId?: string; limit?: number; budgetMs?: number } = {},
    ): Promise<WebhookRun> {
      const { ctx, store } = open(ctxInput);
      const send = deps.webhooks?.send;
      if (!send) throw new ServiceError("unavailable", "No webhook sender here");
      const run: WebhookRun = { scheduled: 0, delivered: 0, failed: 0, disabled: [] };
      await store.transaction(async (tx) => {
        for (const hook of await tx.webhooks.list()) {
          if (hook.status !== "active") continue;
          const events = await tx.eventsSince(hook.cursor, policy.batch);
          const last = events[events.length - 1];
          if (!last) continue;
          for (const e of events)
            if (eventMatches(hook.events, e.action)) {
              await tx.jobs.enqueue({
                type: WEBHOOK_JOB,
                payload: { webhookId: hook.id, seq: e.seq },
                runAt: now().toISOString(),
              });
              run.scheduled += 1;
            }
          await tx.webhooks.put({ ...hook, cursor: last.seq });
        }
      });
      const workerId = options.workerId ?? "webhooks";
      // A run stops claiming jobs once its time budget is spent (wall clock): the rest wait
      // for the next run, so one slow receiver cannot hold the runner.
      const stopAt = options.budgetMs === undefined ? Infinity : Date.now() + options.budgetMs;
      for (let i = 0; i < (options.limit ?? policy.batch) && Date.now() < stopAt; i++) {
        const job = await store.jobs.claim(workerId, policy.leaseMs, now(), [WEBHOOK_JOB]);
        if (!job) break;
        await deliver(ctx, store, send, job, run);
      }
      return run;
    },

    // ---- batch upsert by external id ------------------------------------------------

    async upsertCompanies(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      if (deps.contacts) throw notWithDirectory();
      const data = parse(upsertCompaniesInput, input);
      return command<UpsertResult>(ctxInput, "upsertCompanies", data, options, async (w) => {
        const items: UpsertItemResult[] = [];
        for (const { external, ...patch } of data.items) {
          const id = await w.tx.findExternalId("company", external.system, external.id);
          const current = id ? await w.tx.get("company", id) : undefined;
          if (!current && !patch.name?.trim())
            throw invalid(`A new company needs a name (${external.system}:${external.id})`);
          const r = await editRecord(
            w,
            "company",
            current,
            () => ({ id: newId("company"), name: "" }),
            patch,
            data.provenance,
          );
          if (r.created)
            await w.tx.putExternalId({
              entityType: "company",
              entityId: r.row.id,
              system: external.system,
              externalId: external.id,
            });
          items.push({ external, id: r.row.id, created: r.created, skipped: r.skipped });
        }
        return { items };
      });
    },

    async upsertPeople(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      if (deps.contacts) throw notWithDirectory();
      const data = parse(upsertPeopleInput, input);
      return command<UpsertResult>(ctxInput, "upsertPeople", data, options, async (w) => {
        const items: UpsertItemResult[] = [];
        for (const { external, company, ...patch } of data.items) {
          const companyId = await resolveRef(w.tx, "company", company);
          const id = await w.tx.findExternalId("person", external.system, external.id);
          const current = id ? await w.tx.get("person", id) : undefined;
          if (!current && !patch.name?.trim())
            throw invalid(`A new person needs a name (${external.system}:${external.id})`);
          const r = await editRecord(
            w,
            "person",
            current,
            () => ({ id: newId("person"), name: "" }),
            patch,
            data.provenance,
          );
          let row = r.row;
          if (companyId && row.companyId !== companyId) {
            const { allowed } = await allowedPatch(w, row.id, { companyId });
            if (allowed.companyId) {
              row = { ...row, companyId };
              await w.put("person", row, "person.updated");
              await recordFieldWrites(w, row.id, ["companyId"], data.provenance);
            }
          }
          if (r.created)
            await w.tx.putExternalId({
              entityType: "person",
              entityId: row.id,
              system: external.system,
              externalId: external.id,
            });
          items.push({ external, id: row.id, created: r.created, skipped: r.skipped });
        }
        return { items };
      });
    },

    async upsertDeals(ctxInput: ServiceContext, input: unknown, options?: WriteOptions) {
      const data = parse(upsertDealsInput, input);
      // With the directory a deal holds its parties' ids there (companyRef, personRef).
      const companyKey = deps.contacts ? "companyRef" : "companyId";
      const personKey = deps.contacts ? "personRef" : "primaryPersonId";
      return command<UpsertResult>(ctxInput, "upsertDeals", data, options, async (w) => {
        const items: UpsertItemResult[] = [];
        for (const { external, company, person, source, ...patch } of data.items) {
          const companyId = await resolveRef(w.tx, "company", company);
          const personId = await resolveRef(w.tx, "person", person);
          const existing = await w.tx.findExternalId("deal", external.system, external.id);
          let id = existing;
          let created = false;
          const skipped: string[] = [];
          if (!id) {
            if (!patch.title?.trim())
              throw invalid(`A new deal needs a title (${external.system}:${external.id})`);
            if (patch.ownerId) await assertTeammate(w.ctx, patch.ownerId);
            const base: Deal = {
              id: newId("deal"),
              title: "",
              stage: "new",
              ball: "mine",
              waitingSince: w.iso,
              createdAt: w.iso,
              source: source ?? metaSource(w.ctx.actor.type),
            };
            const { deal, changed } = applyDealPatch(base, patch, w.at);
            // A new deal keeps the ball it was given; waiting starts now.
            deal.waitingSince = w.iso;
            if (companyId) deal[companyKey] = companyId;
            if (personId) deal[personKey] = personId;
            await w.put("deal", deal, "deal.created");
            await recordFieldWrites(w, deal.id, changed, data.provenance);
            await w.tx.putExternalId({
              entityType: "deal",
              entityId: deal.id,
              system: external.system,
              externalId: external.id,
            });
            id = deal.id;
            created = true;
          } else {
            const r = await editDeal(w, id, patch, dealPatchAction(patch), data.provenance);
            skipped.push(...r.skipped);
            const links = await allowedPatch(w, id, {
              ...(companyId ? { [companyKey]: companyId } : {}),
              ...(personId ? { [personKey]: personId } : {}),
            });
            skipped.push(...links.skipped);
            const deal = await liveDeal(w.tx, id);
            const changedLinks = Object.entries(links.allowed).filter(
              ([k, v]) => deal[k as typeof companyKey | typeof personKey] !== v,
            );
            if (changedLinks.length) {
              await w.put("deal", { ...deal, ...links.allowed }, "deal.updated");
              await recordFieldWrites(
                w,
                id,
                changedLinks.map(([k]) => k),
                data.provenance,
              );
            }
          }
          items.push({ external, id, created, skipped });
        }
        return { items };
      });
    },
  };
}

export type Services = ReturnType<typeof createServices>;

/** For callers that hold a stage string from a URL or a tool call. */
export function isStage(value: string): value is Stage {
  return (STAGES as readonly string[]).includes(value);
}
