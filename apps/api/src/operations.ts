// Every operation the api offers, once. REST routes (rest.ts) and MCP tools
// (mcp.ts) are both built from this table: the input schema is core's zod
// schema, the policy action is checked in `runOperation`, and `run` calls the
// core service. No transport adds logic of its own (invariant 6).

import {
  actOnSuggestionInput,
  addNoteInput,
  assignOwnerInput,
  companyIdInput,
  createDealInput,
  createWebhookInput,
  dealIdInput,
  deskInput,
  eventsSinceInput,
  listDealsInput,
  logContactInput,
  listMeetingsInput,
  ingestMessageInput,
  scheduleMeetingInput,
  updateMeetingInput,
  cancelMeetingInput,
  lookupExternalInput,
  moveBallInput,
  personIdInput,
  raiseSuggestionInput,
  searchInput,
  undoInput,
  updateDealInput,
  updateWebhookInput,
  upsertCompaniesInput,
  upsertDealsInput,
  upsertPeopleInput,
  webhookDeliveriesInput,
  webhookIdInput,
  type ServiceContext,
  type Services,
  type WriteOptions,
} from "@quillpath/core";
import type { z } from "zod";
import { HttpError } from "./errors.ts";
import { authorize, type Action, type Principal } from "./principal.ts";

export interface Operation {
  /** Also the MCP tool name. */
  name: string;
  title: string;
  /** For agents: what it does and when to use it. */
  description: string;
  action: Action;
  /** Core's schema; absent when the operation takes no input. */
  input?: z.ZodObject;
  /** Writes take an idempotency key and return a commandId. */
  write: boolean;
  /** False when the operation is not offered as an MCP tool. */
  mcp: boolean;
  run(svc: Services, ctx: ServiceContext, input: unknown, options: WriteOptions): Promise<unknown>;
}

const read = (
  name: string,
  title: string,
  description: string,
  input: z.ZodObject | undefined,
  run: (svc: Services, ctx: ServiceContext, input: unknown) => Promise<unknown>,
): Operation => ({
  name,
  title,
  description,
  action: "records.read",
  ...(input ? { input } : {}),
  write: false,
  mcp: true,
  run: (svc, ctx, i) => run(svc, ctx, i),
});

const write = (
  name: string,
  title: string,
  description: string,
  input: z.ZodObject,
  run: Operation["run"],
  extra: { action?: Action; mcp?: boolean } = {},
): Operation => ({
  name,
  title,
  description,
  action: extra.action ?? "records.write",
  input,
  write: true,
  mcp: extra.mcp ?? true,
  run,
});

/**
 * An administrative operation: not an MCP tool, no idempotency key (a stored result could
 * hold a secret), and its own policy action.
 */
const admin = (
  name: string,
  title: string,
  description: string,
  input: z.ZodObject | undefined,
  run: (svc: Services, ctx: ServiceContext, input: unknown) => Promise<unknown>,
  action: Action,
): Operation => ({
  name,
  title,
  description,
  action,
  ...(input ? { input } : {}),
  write: false,
  mcp: false,
  run: (svc, ctx, i) => run(svc, ctx, i),
});

export const OPERATIONS = [
  // ---- reads ----
  read(
    "list_teammates",
    "List teammates",
    "Members of the workspace with their roles. Use their ids for ownerId and userId.",
    undefined,
    (svc, ctx) => svc.listTeammates(ctx),
  ),
  read(
    "get_desk",
    "Get the desk",
    "The three piles (mine: we must act; theirs: the client must act; done: this week) with the longest-waiting deals first. scope mine is the caller's own deals, team is everyone's.",
    deskInput,
    (svc, ctx, i) => svc.getDesk(ctx, i),
  ),
  read(
    "list_deals",
    "List deals",
    "Deals in pages, with a stage filter, a text filter and a sort. Pass nextCursor back as cursor for the next page.",
    listDealsInput,
    (svc, ctx, i) => svc.listDeals(ctx, i),
  ),
  read(
    "get_deal",
    "Get a deal",
    "A deal with its company, contact, field provenance and locks, and its timeline (newest first).",
    dealIdInput,
    (svc, ctx, i) => svc.getDeal(ctx, i),
  ),
  read(
    "list_interactions",
    "List a deal's interactions",
    "Mail, meetings and notes on a deal, newest first. Summaries only; message bodies are never stored.",
    dealIdInput,
    (svc, ctx, i) => svc.listInteractions(ctx, i),
  ),
  read(
    "get_company",
    "Get a company",
    "A company with field provenance, locks and its ids in other systems.",
    companyIdInput,
    (svc, ctx, i) => svc.getCompany(ctx, i),
  ),
  read(
    "get_person",
    "Get a person",
    "A person with field provenance, locks and their ids in other systems.",
    personIdInput,
    (svc, ctx, i) => svc.getPerson(ctx, i),
  ),
  read(
    "lookup_external",
    "Look up by external id",
    "Finds the company, person or deal that another system's id names (e.g. hubspot company 123). not_found when it is not mapped yet: then upsert it.",
    lookupExternalInput,
    (svc, ctx, i) => svc.lookupExternal(ctx, i),
  ),
  read(
    "search",
    "Search",
    "Deals by title, company or contact, and people by name or email. Every word must match.",
    searchInput,
    (svc, ctx, i) => svc.search(ctx, i),
  ),
  read(
    "changes_since",
    "What changed since",
    "The event log after a sequence number, oldest first. Start with since 0, then pass back next. Each event has actor, action, before and after.",
    eventsSinceInput,
    (svc, ctx, i) => svc.eventsSince(ctx, i),
  ),
  read(
    "list_suggestions",
    "List my open suggestions",
    "Open suggestions, most confident first: for a person the ones they decide (the Today strip), for an agent or key the ones it raised.",
    undefined,
    (svc, ctx) => svc.listSuggestions(ctx),
  ),

  // ---- writes ----
  write(
    "create_deal",
    "Create a deal",
    "A new deal in stage new, ball mine. companyName and contactName create the company and contact.",
    createDealInput,
    (svc, ctx, i, o) => svc.createDeal(ctx, i, o),
  ),
  write(
    "update_deal",
    "Update a deal",
    "Changes a deal's fields and its company and primary contact. Fields you set are locked against AI overwrite. Stage lost takes the deal off the desk; stage won keeps the ball, since there is usually work left (the contract, the start): move it to done when there is none.",
    updateDealInput,
    (svc, ctx, i, o) => svc.updateDeal(ctx, i, o),
  ),
  write(
    "move_ball",
    "Move the ball",
    "Whose turn it is: mine (we act), theirs (the client acts), done (nothing is left to do).",
    moveBallInput,
    (svc, ctx, i, o) => svc.moveBall(ctx, i, o),
  ),
  write(
    "assign_owner",
    "Assign an owner",
    "Which teammate is responsible. Does not change the ball.",
    assignOwnerInput,
    (svc, ctx, i, o) => svc.assignOwner(ctx, i, o),
  ),
  write(
    "add_note",
    "Add a note",
    "A note on the deal's timeline.",
    addNoteInput,
    (svc, ctx, i, o) => svc.addNote(ctx, i, o),
  ),
  write(
    "log_contact",
    "Log contact",
    "Records that we spoke to the client today.",
    logContactInput,
    (svc, ctx, i, o) => svc.logContact(ctx, i, o),
  ),
  write(
    "ingest_message",
    "Ingest a mail message",
    "Hands quillpath one message from the organization's shared mailbox (headers, addresses, subject, date, text). It is tied to a deal by its thread, a deal tag or the outside person's address. Whose turn it is follows who wrote, for a message newer than the deal's last contact; an older one is only recorded. It is recorded as the mailbox (actor `mail:<you>`), so it never overrides or locks what a person set. The same Message-ID twice changes nothing and answers duplicate: true with commandId null. Only the subject and the first 160 characters of the text are kept, as its summary. For a long message send only the start of the text: a request is at most 256 KB.",
    ingestMessageInput,
    (svc, ctx, i, o) => svc.ingestMessage(ctx, i, o),
    { action: "mail.ingest" },
  ),
  write(
    "schedule_meeting",
    "Schedule a meeting",
    "Puts a meeting on a deal at a time (with an offset): the deal's next step is set and it moves to Theirs. Nothing is sent and no calendar is written; a person adds it to their calendar from the drawer.",
    scheduleMeetingInput,
    (svc, ctx, i, o) => svc.scheduleMeeting(ctx, i, o),
  ),
  write(
    "update_meeting",
    "Change a meeting",
    "Moves a scheduled meeting to another time, or changes its length or title; give nextStep to update the deal's next step with it.",
    updateMeetingInput,
    (svc, ctx, i, o) => svc.updateMeeting(ctx, i, o),
  ),
  write(
    "cancel_meeting",
    "Cancel a meeting",
    "Takes a scheduled meeting off its deal. Whose turn and the next step are left as they are.",
    cancelMeetingInput,
    (svc, ctx, i, o) => svc.cancelMeeting(ctx, i, o),
  ),
  read(
    "list_meetings",
    "List meetings",
    "Meetings starting between from and to (at most 62 days), earliest first, with their deal's title and company.",
    listMeetingsInput,
    (svc, ctx, i) => svc.listMeetings(ctx, i),
  ),
  write(
    "upsert_companies",
    "Upsert companies",
    "Creates or updates up to 100 companies by their id in another system. Safe to repeat.",
    upsertCompaniesInput,
    (svc, ctx, i, o) => svc.upsertCompanies(ctx, i, o),
  ),
  write(
    "upsert_people",
    "Upsert people",
    "Creates or updates up to 100 people by external id, linked to a company by id or external id.",
    upsertPeopleInput,
    (svc, ctx, i, o) => svc.upsertPeople(ctx, i, o),
  ),
  write(
    "upsert_deals",
    "Upsert deals",
    "Creates or updates up to 100 deals by external id, linked to a company and contact by id (as get_deal and search show it) or by external id.",
    upsertDealsInput,
    (svc, ctx, i, o) => svc.upsertDeals(ctx, i, o),
  ),
  write(
    "raise_suggestion",
    "Raise a suggestion",
    "Proposes something for a person to decide: a follow-up draft, a stale proposal, a meeting brief, a question, a deal to confirm. Changes nothing and sends nothing until the person accepts it in quillpath.",
    raiseSuggestionInput,
    (svc, ctx, i, o) => svc.raiseSuggestion(ctx, i, o),
  ),
  write(
    "act_on_suggestion",
    "Act on a suggestion",
    "A person accepts, snoozes or rejects a suggestion.",
    actOnSuggestionInput,
    (svc, ctx, i, o) => svc.actOnSuggestion(ctx, i, o),
    // Not an MCP tool: an agent proposes, a person decides (invariant 4).
    { action: "suggestion.decide", mcp: false },
  ),
  write(
    "undo",
    "Undo a command",
    "Reverts every change a command made (pass the commandId a write returned) as a new command.",
    undoInput,
    (svc, ctx, i, o) => svc.undo(ctx, i, o),
  ),

  // ---- administration: REST only (never MCP) -------------------------------------
  admin(
    "list_webhooks",
    "List webhooks",
    "The org's outgoing webhooks: URL, event filter, status and failures. Never a secret.",
    undefined,
    (svc, ctx) => svc.listWebhooks(ctx),
    "webhook.manage",
  ),
  admin(
    "create_webhook",
    "Create a webhook",
    "Registers a URL for the org's events from now on. The signing secret is in this answer only.",
    createWebhookInput,
    (svc, ctx, i) => svc.createWebhook(ctx, i),
    "webhook.manage",
  ),
  admin(
    "update_webhook",
    "Update a webhook",
    "Changes the URL, event filter or description, or turns it off or on.",
    updateWebhookInput,
    (svc, ctx, i) => svc.updateWebhook(ctx, i),
    "webhook.manage",
  ),
  admin(
    "delete_webhook",
    "Delete a webhook",
    "Deletes the webhook and its delivery log.",
    webhookIdInput,
    (svc, ctx, i) => svc.deleteWebhook(ctx, i),
    "webhook.manage",
  ),
  admin(
    "list_webhook_deliveries",
    "List webhook deliveries",
    "The webhook's recent delivery attempts, newest first.",
    webhookDeliveriesInput,
    (svc, ctx, i) => svc.listWebhookDeliveries(ctx, i),
    "webhook.manage",
  ),
  admin(
    "ping_webhook",
    "Ping a webhook",
    "Queues a signed ping to the webhook.",
    webhookIdInput,
    (svc, ctx, i) => svc.pingWebhook(ctx, i),
    "webhook.manage",
  ),
] as const satisfies readonly Operation[];

export type OperationName = (typeof OPERATIONS)[number]["name"];

const BY_NAME = new Map<string, Operation>(OPERATIONS.map((op) => [op.name, op]));

export function operation(name: OperationName): Operation {
  return BY_NAME.get(name)!;
}

/** An extension's check before an operation (extensions.ts); it may refuse, never change it. */
export type OperationGuard = (operation: string, input: unknown) => Promise<void>;

/**
 * Policy check, extensions' guards, then the core call. The single entry point for every
 * transport (REST, MCP, the OAuth tools), so a guard cannot be gone around.
 */
export async function runOperation(
  op: Operation,
  services: Services,
  principal: Principal,
  input: unknown,
  options: WriteOptions,
  guard: OperationGuard,
): Promise<unknown> {
  const decision = authorize(principal, op.action);
  if (!decision.ok) throw new HttpError("forbidden", decision.message);
  await guard(op.name, input ?? {});
  const ctx: ServiceContext = {
    orgId: principal.orgId,
    actor: { id: principal.actor, type: principal.actorType },
    ...(op.name === "undo" && authorize(principal, "records.undo_any").ok ? { undoAny: true } : {}),
  };
  return op.run(services, ctx, input ?? {}, op.write ? options : {});
}
