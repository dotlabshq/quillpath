// The REST implementation: one fetch per method over the public routes in
// docs/API.md. The browser calls the app's own origin (`/app/api/v1/...`); the
// route handler in app/api/v1/[...path] forwards to the api's `/v1/...` with
// the credentials, so no token reaches client JavaScript and no CORS is
// needed (decision 50).
//
// Every write carries a fresh Idempotency-Key, so a retried request cannot
// apply twice. Errors arrive as the api's envelope and leave as AdapterError.

import { APP_BASE } from "../boot";
import type {
  DealDetail,
  DealList,
  DealListQuery,
  MeetingView,
  Desk,
  MutationResult,
  SearchHit,
  SuggestionView,
  Teammate,
  Webhook,
  WebhookDelivery,
} from "@quillpath/core";
import {
  AdapterError,
  type AdapterErrorCode,
  type ChangePage,
  type CreatedWebhook,
  type DataAdapter,
  type Session,
} from "./adapter";

export interface LiveOptions {
  orgId: string;
  /** Default "/api" (the web's proxy, same origin). Tests pass the in-process api's origin. */
  baseUrl?: string;
  /** Injected for tests; defaults to the global fetch. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Idempotency keys; injected for tests. */
  newKey?: () => string;
}

/** The api's error codes the screens branch on; the rest are `unavailable`. */
const PASSED: ReadonlySet<string> = new Set<AdapterErrorCode>([
  "not_found",
  "invalid",
  "conflict",
  "forbidden",
  "unauthenticated",
  "org_required",
]);

interface Envelope {
  error?: { code?: unknown; message?: unknown; issues?: { path: string; message: string }[] };
}

/** The api's error envelope (or a bare status) → the adapter's error. */
export function toAdapterError(status: number, body: unknown): AdapterError {
  const e = (body as Envelope | null)?.error;
  const code = typeof e?.code === "string" ? e.code : "";
  let message = typeof e?.message === "string" ? e.message : `HTTP ${status}`;
  const issues = Array.isArray(e?.issues)
    ? e.issues.filter((i) => typeof i?.path === "string" && typeof i?.message === "string")
    : [];
  const issue = issues[0];
  if (issue) message = `${message}: ${issue.path ? `${issue.path}: ` : ""}${issue.message}`;
  if (PASSED.has(code)) return new AdapterError(code as AdapterErrorCode, message, issues);
  if (code === "method_not_allowed") return new AdapterError("invalid", message);
  if (!code && status === 401) return new AdapterError("unauthenticated", message);
  if (!code && status === 404) return new AdapterError("not_found", message);
  // An extension's own refusal (a plan's limit, say): refused, with its message.
  if (code && [402, 403, 409, 422, 429].includes(status))
    return new AdapterError("forbidden", message);
  return new AdapterError("unavailable", message);
}

type Query = Record<string, string | number | undefined>;

function queryString(q: Query): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined) params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : "";
}

const seg = encodeURIComponent;

export function createLiveAdapter(options: LiveOptions): DataAdapter {
  const base = (options.baseUrl ?? `${APP_BASE}/api`).replace(/\/+$/, "");
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const newKey = options.newKey ?? (() => crypto.randomUUID());

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Org-Id": options.orgId,
    };
    if (method !== "GET") headers["Idempotency-Key"] = newKey();
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers,
        cache: "no-store",
        credentials: "same-origin",
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new AdapterError("unavailable", `quillpath cannot be reached (${(e as Error).name})`);
    }
    const text = await res.text();
    let parsed: unknown = undefined;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new AdapterError("unavailable", `Not JSON from ${path}`);
      }
    }
    if (!res.ok) throw toAdapterError(res.status, parsed);
    return parsed as T;
  }

  const get = <T>(path: string) => request<T>("GET", path);
  const post = <T = MutationResult>(path: string, body?: unknown) =>
    request<T>("POST", path, body ?? {});

  return {
    mode: "live",

    session: () => get<Session>("/v1/session"),
    openExtension: (href) => {
      if (!href.startsWith("/v1/x/"))
        return Promise.reject(new AdapterError("invalid", "Not an extension link"));
      return get<{ url?: string }>(href);
    },
    listTeammates: () => get<Teammate[]>("/v1/teammates"),

    // The scope is always sent, though the api defaults it to team (decision 49).
    getDesk: (scope) => get<Desk>(`/v1/desk${queryString({ scope })}`),
    listDeals: (q: DealListQuery) =>
      get<DealList>(
        `/v1/deals${queryString({
          scope: q.scope,
          stage: q.stage,
          q: q.q,
          sort: q.sort,
          dir: q.dir,
          cursor: q.cursor,
          limit: q.limit,
        })}`,
      ),
    getDeal: (id) => get<DealDetail>(`/v1/deals/${seg(id)}`),
    search: (q) => get<SearchHit[]>(`/v1/search${queryString({ q })}`),

    createDeal: (input) => post("/v1/deals", input),
    updateDeal: (id, edit) => request<MutationResult>("PATCH", `/v1/deals/${seg(id)}`, edit),
    moveBall: (id, ball) => post(`/v1/deals/${seg(id)}/ball`, { ball }),
    assignOwner: (id, ownerId) => post(`/v1/deals/${seg(id)}/owner`, { ownerId }),
    addNote: (id, text) => post(`/v1/deals/${seg(id)}/notes`, { text }),
    logContact: (id) => post(`/v1/deals/${seg(id)}/contacts`),
    scheduleMeeting: (id, meeting) => post(`/v1/deals/${seg(id)}/meetings`, meeting),
    updateMeeting: (id, change) =>
      request<MutationResult>("PATCH", `/v1/meetings/${seg(id)}`, change),
    cancelMeeting: (id) => request<MutationResult>("DELETE", `/v1/meetings/${seg(id)}`),
    listMeetings: (from, to) =>
      get<MeetingView[]>(`/v1/meetings?${new URLSearchParams({ from, to }).toString()}`),

    listSuggestions: () => get<SuggestionView[]>("/v1/suggestions?status=open"),
    actOnSuggestion: (id, verb, opts) =>
      post(
        `/v1/suggestions/${seg(id)}/${seg(verb)}`,
        opts?.draft !== undefined ? { draft: opts.draft } : {},
      ),

    undo: (commandId) => post(`/v1/commands/${seg(commandId)}/undo`),

    changesSince: (since, limit) => get<ChangePage>(`/v1/events${queryString({ since, limit })}`),

    listWebhooks: () => get<Webhook[]>("/v1/webhooks"),
    calendarFeed: () => get<{ active: boolean; createdAt?: string }>("/v1/calendar/feed"),
    createCalendarFeed: () => request<{ url: string }>("POST", "/v1/calendar/feed", {}),
    removeCalendarFeed: async () => {
      await request("DELETE", "/v1/calendar/feed");
    },
    createWebhook: (input) => post<CreatedWebhook>("/v1/webhooks", input),
    updateWebhook: (id, edit) =>
      request<MutationResult & { webhook: Webhook }>("PATCH", `/v1/webhooks/${seg(id)}`, edit),
    deleteWebhook: (id) => request<MutationResult>("DELETE", `/v1/webhooks/${seg(id)}`),
    listWebhookDeliveries: (id, limit) =>
      get<WebhookDelivery[]>(`/v1/webhooks/${seg(id)}/deliveries${queryString({ limit })}`),
    pingWebhook: (id) => post<{ queued: true; jobId: string }>(`/v1/webhooks/${seg(id)}/ping`),
  };
}
