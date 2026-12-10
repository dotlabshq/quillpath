// The web app's view of quillpath's data, shaped as the REST API (docs/API.md):
// async, prefixed ids, cursor pagination, typed errors. Two implementations:
// `mock` (core's services in memory) and `live` (REST through the web's
// same-origin /v1 proxy). Screens import only this interface, through
// `lib/data/index.ts`.
//
// Every write returns a MutationResult; `undo(commandId)` reverts that command.

import type {
  MeetingView,
  CreateDealInput,
  DomainEvent,
  DealDetail,
  DealList,
  DealEdit,
  DealListQuery,
  Desk,
  DeskScope,
  MutationResult,
  SearchHit,
  SuggestionVerb,
  SuggestionView,
  Teammate,
  Webhook,
  WebhookDelivery,
  Workspace,
} from "@quillpath/core";

/** Who is calling, in which workspace. Comes from the baseworks realm when live. */
export interface Session {
  user: Teammate;
  workspace: Workspace;
  workspaces: Workspace[];
  /** Links the api's extensions add for this caller (none in quillpath itself). */
  extensions?: ExtensionLink[];
}

/** What a `status` placement shows in the top bar: a short text, and an action the caller may take. */
export interface ExtensionStatus {
  text: string;
  /** The action's label ("Upgrade to Pro"); with `href`, the badge is a button. */
  cta?: string;
  /** An extension route (/v1/x/...) that answers `{ url }` to open. */
  href?: string;
}

/** A link an extension added: `href` is an api path (/v1/x/...) or an outside https page. */
export interface ExtensionLink {
  id: string;
  label: string;
  href: string;
  placement: string;
}

/**
 * A deal edit: deal fields as in core, plus edits to the deal's company and
 * primary person, which are created on first edit when the deal has none.
 * REST: PATCH /v1/deals/{id}. The shapes are core's input schemas.
 */
export type { CompanyPatch, DealEdit, MeetingView, PersonPatch } from "@quillpath/core";

export interface NewMeeting {
  /** When it starts (ISO with an offset). */
  at: string;
  durationMin?: number;
  title?: string;
  /** The next step, in the person's language. */
  nextStep?: string;
}
export type NewDeal = CreateDealInput;

export type AdapterErrorCode =
  | "not_found"
  | "invalid"
  | "conflict"
  | "forbidden"
  | "not_implemented"
  /** No session or an expired one: sign in again (realm mode). */
  | "unauthenticated"
  /** No workspace chosen. */
  | "org_required"
  /** The api or the realm did not answer, or answered with a server error. */
  | "unavailable";

/** One page of the change feed: GET /v1/events?since= */
export interface ChangePage {
  events: DomainEvent[];
  /** Pass back as `since`. */
  next: number;
  /** The newest sequence in the log. */
  head: number;
}

/** What creating a key answers: the only time its secret is ever shown. */

/** A field-level problem from validation: `path` names the input field (`url`). */
export interface AdapterIssue {
  path: string;
  message: string;
}

/** The error shape of the API: a code a screen can branch on, and a message for logs. */
export class AdapterError extends Error {
  readonly code: AdapterErrorCode;
  /** With `invalid`: which fields were refused, so a form can show it next to the field. */
  readonly issues: AdapterIssue[];
  constructor(code: AdapterErrorCode, message: string, issues: AdapterIssue[] = []) {
    super(message);
    this.name = "AdapterError";
    this.code = code;
    this.issues = issues;
  }
}

/** What creating a webhook answers: the only time its signing secret is ever shown. */
export interface CreatedWebhook {
  webhook: Webhook;
  secret: string;
  commandId: string;
}

/** A webhook edit. `description: null` clears it; `enabled` turns it off or on again. */
export interface WebhookEdit {
  url?: string;
  events?: string[];
  description?: string | null;
  enabled?: boolean;
}

export interface DataAdapter {
  readonly mode: "mock" | "live";

  /** GET /v1/session */
  session(): Promise<Session>;
  /**
   * GET an extension's route (/v1/x/...), with the org header. A link answers `{ url }` to open;
   * a status answers `{ text, cta?, href? }` (ExtensionStatus).
   */
  openExtension(href: string): Promise<{ url?: string } & Partial<ExtensionStatus>>;
  /** GET /v1/teammates */
  listTeammates(): Promise<Teammate[]>;

  /** GET /v1/desk?scope= — the three piles, longest-waiting first. */
  getDesk(scope: DeskScope): Promise<Desk>;
  /** GET /v1/deals?scope=&stage=&q=&sort=&dir=&cursor=&limit= */
  listDeals(query: DealListQuery): Promise<DealList>;
  /** GET /v1/deals/{id}?include=timeline,field_meta */
  getDeal(id: string): Promise<DealDetail>;
  /** GET /v1/search?q= — deals and people. */
  search(q: string): Promise<SearchHit[]>;

  /** POST /v1/deals */
  createDeal(input: NewDeal): Promise<MutationResult>;
  /** PATCH /v1/deals/{id}. A field a person sets is locked against AI overwrite. */
  updateDeal(id: string, edit: DealEdit): Promise<MutationResult>;
  /** POST /v1/deals/{id}/ball */
  moveBall(id: string, ball: "mine" | "theirs" | "done"): Promise<MutationResult>;
  /** POST /v1/deals/{id}/owner */
  assignOwner(id: string, userId: string): Promise<MutationResult>;
  /** POST /v1/deals/{id}/notes */
  addNote(id: string, text: string): Promise<MutationResult>;
  /** POST /v1/deals/{id}/contacts — "I spoke to them today". */
  logContact(id: string): Promise<MutationResult>;
  /** POST /v1/deals/{id}/meetings — a meeting, the next step, and the sheet to Theirs. */
  scheduleMeeting(id: string, meeting: NewMeeting): Promise<MutationResult>;
  /** PATCH /v1/meetings/{id} — another time, length or title. */
  updateMeeting(id: string, change: Partial<NewMeeting>): Promise<MutationResult>;
  /** DELETE /v1/meetings/{id} */
  cancelMeeting(id: string): Promise<MutationResult>;
  /** GET /v1/meetings?from=&to= — the day strip's meetings. */
  listMeetings(from: string, to: string): Promise<MeetingView[]>;

  /** GET /v1/suggestions?status=open — the Today strip. */
  listSuggestions(): Promise<SuggestionView[]>;
  /** POST /v1/suggestions/{id}/{verb}. A follow-up's draft may be edited before it is accepted. */
  actOnSuggestion(
    id: string,
    verb: SuggestionVerb,
    options?: { draft?: string },
  ): Promise<MutationResult>;

  /** POST /v1/commands/{id}/undo — appends the previous values as a new command. */
  undo(commandId: string): Promise<MutationResult>;

  /** GET /v1/events?since=&limit= — the change feed, for live refresh. */
  changesSince(since: number, limit?: number): Promise<ChangePage>;

  // Org-owned API keys: an admin signed in only; anyone else, and any key, is `forbidden`.
  // Created and revoked, never undone.

  // Outgoing webhooks: an admin signed in only (`webhook.manage`); anyone else, and any key,
  // is `forbidden`. Changes are events but cannot be undone.

  /** GET /v1/webhooks — without secrets. */
  listWebhooks(): Promise<Webhook[]>;
  /** GET /v1/calendar/feed: whether the person has a private calendar feed. */
  calendarFeed(): Promise<{ active: boolean; createdAt?: string }>;
  /** POST /v1/calendar/feed: a new address (shown once; the old one stops working). */
  createCalendarFeed(): Promise<{ url: string }>;
  /** DELETE /v1/calendar/feed */
  removeCalendarFeed(): Promise<void>;
  /**
   * POST /v1/webhooks → 201. `events` empty or absent: every event. The signing secret is in
   * this answer only. A refused URL is `invalid` with an issue on `url`.
   */
  createWebhook(input: {
    url: string;
    events?: string[];
    description?: string;
  }): Promise<CreatedWebhook>;
  /** PATCH /v1/webhooks/{id} */
  updateWebhook(id: string, edit: WebhookEdit): Promise<MutationResult & { webhook: Webhook }>;
  /** DELETE /v1/webhooks/{id} */
  deleteWebhook(id: string): Promise<MutationResult>;
  /** GET /v1/webhooks/{id}/deliveries?limit= — newest first. */
  listWebhookDeliveries(id: string, limit?: number): Promise<WebhookDelivery[]>;
  /** POST /v1/webhooks/{id}/ping → 202. Queues a signed ping; the webhook must be on. */
  pingWebhook(id: string): Promise<{ queued: true; jobId: string }>;
}
