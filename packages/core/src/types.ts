// Domain types. Keep in step with docs/DATA_MODEL.md and packages/db/src/schema.ts.

export type Stage = "new" | "talking" | "proposal" | "won" | "lost";

/** Who must act next. Null when the deal is lost. */
export type Ball = "mine" | "theirs" | "done";

export type Role = "admin" | "member" | "read_only";

/** A member of the workspace, as the screens need them. Identity lives in the baseworks realm. */
export interface Teammate {
  id: string; // usr_...
  name: string;
  email?: string;
  role: Role;
}

/** A workspace is a baseworks org. */
export interface Workspace {
  id: string; // org_...
  name: string;
  memberCount: number;
  /** The caller's role in it. */
  role: Role;
}

/** Who performed a write. Field locks block only "system". */
export type ActorType = "user" | "api_key" | "mcp" | "system";

/** Who performed a write, as the service layer records it. */
export interface Actor {
  /** usr_... for a person; the key, MCP client or job id otherwise. */
  id: string;
  type: ActorType;
}

/** Every service call carries one. `orgId` is the tenant: the canonical baseworks org id. */
export interface ServiceContext {
  orgId: string;
  actor: Actor;
  /**
   * The caller may undo other actors' commands (an admin, as a person). Without it, undo
   * takes back only the caller's own commands.
   */
  undoAny?: boolean | undefined;
}

export interface Company {
  id: string; // cmp_...
  name: string;
  domain?: string;
  website?: string;
  taxId?: string; // free text
  country?: string;
  address?: string;
  archivedAt?: string;
}

export interface Person {
  id: string; // per_...
  companyId?: string;
  name: string;
  email?: string;
  phone?: string;
  role?: string;
  archivedAt?: string;
}

export interface Deal {
  id: string; // deal_...
  title: string;
  companyId?: string;
  primaryPersonId?: string;
  /**
   * The company and contact in the realm's contact directory (customers-service), when it holds
   * them (decision 76): its ids, with no copy here. Then `companyId` and `primaryPersonId` stay
   * empty.
   */
  companyRef?: string;
  personRef?: string;
  ownerId?: string;
  stage: Stage;
  ball: Ball | null;
  nextStep?: string;
  value?: { minor: number; currency: string };
  source?: string;
  waitingSince: string; // ISO, resets when ball changes
  lastContactAt?: string;
  createdAt: string;
  archivedAt?: string;
}

export interface Interaction {
  id: string; // int_...
  dealId?: string;
  type: "email" | "meeting" | "note" | "system";
  direction?: "in" | "out";
  /** When it happened; for a scheduled meeting, when it starts (decision 77). */
  occurredAt: string;
  /** A meeting's length in minutes. */
  durationMin?: number;
  summary: string; // never a full message body
  sourceRef?: string;
  shared: boolean;
}

export interface FieldMeta {
  entityId: string;
  field: string;
  source: ActorType extends infer A ? (A extends "api_key" ? "api" : A) : never;
  confidence?: number;
  sourceRef?: string;
  /** One sentence answering "why does it say this?" for a derived value. */
  reason?: string;
  locked: boolean;
}

export type SuggestionType =
  "follow_up" | "stale_proposal" | "meeting_brief" | "question" | "confirm_deal";

/** What a suggestion says and carries. Generated text is data, in the user's language. */
export interface SuggestionPayload {
  /** The one sentence shown in the Today strip. */
  summary: string;
  /** follow_up: the draft message, editable before sending. */
  draft?: string;
  /** meeting_brief: the brief, one point per line. */
  brief?: string[];
}

export interface Suggestion {
  id: string; // sug_...
  dealId?: string;
  userId: string;
  /** Who raised it: an agent's, key's or person's actor id, or `mail`. */
  raisedBy?: string;
  type: SuggestionType;
  payload: SuggestionPayload; // validated per type when raised (schemas.ts)
  evidence: { label: string; sourceRef?: string }[];
  confidence: number;
  status: "open" | "accepted" | "snoozed" | "dismissed";
  edited: boolean;
  createdAt: string;
  actedAt?: string;
}

export type EventEntity =
  | "deal"
  | "company"
  | "person"
  | "interaction"
  | "suggestion"
  | "field_meta"
  /** Org-owned API keys (iam's records): created and revoked, never undone. */
  | "api_key"
  /** Outgoing webhooks: snapshots never carry the signing secret. */
  | "webhook";

export interface DomainEvent {
  id: string; // evt_...
  /** Per-org, gapless within a database, increasing. The change feed reads by it. */
  seq: number;
  actorId: string | null;
  actorType: ActorType;
  /** The kind of record the snapshots hold. Field meta events hang off their record's id. */
  entityType: EventEntity;
  entityId: string;
  action: string; // deal.ball_changed, deal.assigned, deal.stage_changed, ...
  before: unknown;
  after: unknown;
  /** Events written by one command share it. Undo reverts a whole command. */
  commandId: string;
  /** Set on the original events when their command is undone. */
  undoneBy?: string;
  createdAt: string;
}

/** Rule: a system write must skip any field whose meta is locked. */
export function canSystemWrite(meta: FieldMeta | undefined): boolean {
  return !meta?.locked;
}

/** Rule: days a sheet has been waiting, used for aging on the desk. */
export function waitingDays(deal: Pick<Deal, "waitingSince">, now: Date): number {
  const ms = now.getTime() - new Date(deal.waitingSince).getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
}

/** An outgoing webhook as quillpath shows it. The signing secret is never part of it. */
export interface Webhook {
  id: string; // whk_...
  url: string;
  /** Event action patterns (`deal.*`, `suggestion.created`); empty means every event. */
  events: string[];
  description?: string;
  status: "active" | "disabled";
  /** Why it is disabled: a person turned it off, or it kept failing. */
  disabledReason?: "manual" | "failures";
  /** Failed attempts in a row; reset by a success. */
  failureCount: number;
  lastDeliveryAt?: string;
  lastStatus?: "ok" | "failed";
  createdAt: string;
  updatedAt: string;
}

/** One attempt to deliver one event (or a ping) to a webhook. */
export interface WebhookDelivery {
  id: string; // whd_...
  webhookId: string;
  /** Null for a ping. */
  eventId: string | null;
  eventSeq: number | null;
  action: string;
  attempt: number;
  status: "ok" | "failed";
  httpStatus?: number;
  /** A short reason, never the response body. */
  error?: string;
  durationMs: number;
  createdAt: string;
}
