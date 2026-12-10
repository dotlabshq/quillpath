// Outgoing webhooks: the parts with no I/O. Signing, event filters, the retry
// schedule and the read view. The services (services.ts) store webhooks and
// run deliveries; the api supplies the HTTP sender and the URL policy (SSRF).
//
// A delivery is a POST of JSON with these headers:
//
//   Quillpath-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>
//   Quillpath-Timestamp: <unix seconds>
//   Quillpath-Delivery:  <job id, the same on every retry of one delivery>
//   Quillpath-Event:     <event action, or "ping">
//   Quillpath-Event-Id:  <evt_...> (not on a ping)
//
// The body is `{ type: "event", webhookId, orgId, event }` with `event` exactly
// as GET /v1/events returns it, or `{ type: "ping", webhookId, orgId, sentAt }`.

import type { WebhookRow } from "./store.js";
import type { Webhook } from "./types.js";

export const WEBHOOK_JOB = "webhook.deliver";

export interface WebhookPolicy {
  /** Attempts per delivery, the first included. */
  maxAttempts: number;
  /** Wait before attempt 2, 3, ...; the last value repeats. */
  backoffMs: readonly number[];
  /** Failed attempts in a row (any events) after which the webhook is disabled. */
  disableAfter: number;
  /** Delivery log rows kept per webhook. */
  keepDeliveries: number;
  /** Events scheduled per webhook per run, and deliveries per run. */
  batch: number;
  /** A claimed delivery is retried by another run after this long. */
  leaseMs: number;
}

export const DEFAULT_WEBHOOK_POLICY: WebhookPolicy = {
  maxAttempts: 6,
  backoffMs: [30_000, 120_000, 600_000, 1_800_000, 7_200_000],
  disableAfter: 15,
  keepDeliveries: 100,
  batch: 50,
  leaseMs: 60_000,
};

export interface WebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Sends one request. Resolves with the HTTP status; rejects on a network error or a refused address. */
export interface WebhookSender {
  send(request: WebhookRequest): Promise<{ status: number }>;
}

/** The URL policy: a reason to refuse the URL, or null. The api's checks https and private addresses. */
export type WebhookUrlCheck = (url: string) => Promise<string | null>;

/** `*` or empty: everything; `deal.*`: every action starting `deal.`; otherwise an exact action. */
export function eventMatches(patterns: readonly string[], action: string): boolean {
  if (patterns.length === 0) return true;
  return patterns.some((p) =>
    p === "*" ? true : p.endsWith(".*") ? action.startsWith(p.slice(0, -1)) : p === action,
  );
}

const hex = (bytes: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Hex HMAC-SHA256 of `<timestamp>.<body>` with the webhook's secret. */
export async function signWebhook(
  secret: string,
  timestamp: number,
  body: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${timestamp}.${body}`)));
}

/** A new signing secret: `whsec_` and 32 random bytes. */
export function newWebhookSecret(): string {
  return `whsec_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
}

/** Wait before the next attempt after `attempts` attempts. */
export function backoffAfter(policy: WebhookPolicy, attempts: number): number {
  const list = policy.backoffMs;
  return list[Math.min(Math.max(attempts - 1, 0), list.length - 1)] ?? 60_000;
}

/** The read view: no secret, no cursor. */
export function webhookView(row: WebhookRow): Webhook {
  const view: Webhook & Partial<Pick<WebhookRow, "secret" | "cursor">> = structuredClone(row);
  delete view.secret;
  delete view.cursor;
  return view;
}

/**
 * A webhook as the event log keeps it: no secret, and the url cut to its origin. A Slack or
 * Zapier url is a credential, and the feed is open to every reader (security review M4).
 */
export function webhookEventView(row: WebhookRow): Webhook {
  const view = webhookView(row);
  try {
    view.url = new URL(row.url).origin;
  } catch {
    view.url = "";
  }
  return view;
}
