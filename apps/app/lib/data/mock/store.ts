// The mock adapter: the real service layer from @quillpath/core running on its
// in-memory store, seeded per workspace. There is no product logic here; the
// same services run on SQLite behind the API (architecture §3, invariant 6).

import {
  ServiceError,
  createMemoryDatabase,
  createServices,
  listDirectory,
  memoryStore,
  seedMemoryStore,
} from "@quillpath/core";
import type { DealPatch, DomainEvent, ServiceContext } from "@quillpath/core";
import { AdapterError, type DataAdapter, type Session } from "../adapter";
import { ME, WORKSPACES, seedFor } from "./seed";

export interface MockOptions {
  orgId: string;
  /** Injected for tests. */
  now?: () => Date;
  actorId?: string;
}

export interface MockAdapter extends DataAdapter {
  /** Not part of the screens' interface: how ingestion will write. Respects field locks. */
  systemUpdate(dealId: string, patch: DealPatch): Promise<{ skipped: string[] }>;
  /** For tests: the event log as stored. */
  events(): DomainEvent[];
}

const clone = <T>(v: T): T => structuredClone(v);

/** Service errors become the adapter's error, as the live adapter maps HTTP errors. */
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ServiceError)
      throw new AdapterError(error.code, error.message, error.issues);
    throw error;
  }
}

export function createMockAdapter(options: MockOptions): MockAdapter {
  const { orgId } = options;
  const now = options.now ?? (() => new Date());
  const me = options.actorId ?? ME;
  const workspace = WORKSPACES.find((w) => w.id === orgId);
  if (!workspace) throw new AdapterError("not_found", `No workspace ${orgId}`);
  const role = workspace.role;

  const seed = seedFor(orgId, now());
  const db = createMemoryDatabase();
  seedMemoryStore(db, orgId, seed);
  const services = createServices({
    open: (id) => memoryStore(db, id),
    directory: listDirectory(async () => clone(seed.teammates)),
    now,
  });
  const ctx: ServiceContext = { orgId, actor: { id: me, type: "user" } };
  const system: ServiceContext = { orgId, actor: { id: "system", type: "system" } };

  /** Keys and webhooks are an admin's, as the api's REST routes require (the service layer leaves it to them). */
  async function asAdmin<T>(fn: () => Promise<T>): Promise<T> {
    const user = seed.teammates.find((t) => t.id === me);
    if (role !== "admin" || user?.role !== "admin")
      throw new AdapterError("forbidden", "Only an admin manages API keys");
    return call(fn);
  }

  return {
    mode: "mock",

    async openExtension(): Promise<{ url?: string }> {
      throw new AdapterError("unavailable", "Extensions are not in the preview");
    },
    async session(): Promise<Session> {
      const user = seed.teammates.find((t) => t.id === me);
      if (!user) throw new AdapterError("not_found", `No user ${me}`);
      return { user: clone(user), workspace: clone(workspace), workspaces: clone(WORKSPACES) };
    },

    listTeammates: () => call(() => services.listTeammates(ctx)),
    getDesk: (scope) => call(() => services.getDesk(ctx, { scope })),
    listDeals: (query) => call(() => services.listDeals(ctx, query)),
    getDeal: (id) => call(() => services.getDeal(ctx, { id })),
    search: (q) => call(() => services.search(ctx, { q })),
    createDeal: (input) => call(() => services.createDeal(ctx, input)),
    updateDeal: (id, edit) => call(() => services.updateDeal(ctx, { ...edit, id })),
    moveBall: (id, ball) => call(() => services.moveBall(ctx, { id, ball })),
    assignOwner: (id, ownerId) => call(() => services.assignOwner(ctx, { id, ownerId })),
    addNote: (id, text) => call(() => services.addNote(ctx, { id, text })),
    logContact: (id) => call(() => services.logContact(ctx, { id })),
    scheduleMeeting: (id, meeting) => call(() => services.scheduleMeeting(ctx, { ...meeting, id })),
    updateMeeting: (id, change) => call(() => services.updateMeeting(ctx, { ...change, id })),
    cancelMeeting: (id) => call(() => services.cancelMeeting(ctx, { id })),
    listMeetings: (from, to) => call(() => services.listMeetings(ctx, { from, to })),
    listSuggestions: () => call(() => services.listSuggestions(ctx)),
    actOnSuggestion: (id, verb, opts) =>
      call(() =>
        services.actOnSuggestion(ctx, {
          id,
          verb,
          ...(opts?.draft !== undefined ? { draft: opts.draft } : {}),
        }),
      ),
    undo: (commandId) => call(() => services.undo(ctx, { commandId })),
    changesSince: (since, limit) =>
      call(() => services.eventsSince(ctx, limit === undefined ? { since } : { since, limit })),

    // No delivery runner in the mock: deliveries stay empty and pings only queue.
    listWebhooks: () => asAdmin(() => services.listWebhooks(ctx)),
    // The calendar feed is served by the api; the preview has none.
    calendarFeed: async () => ({ active: false }),
    createCalendarFeed: async () => {
      throw new AdapterError("unavailable", "The calendar feed is not in the preview");
    },
    removeCalendarFeed: async () => {},
    createWebhook: (input) =>
      asAdmin(async () => {
        const r = await services.createWebhook(ctx, input);
        return { webhook: r.webhook, secret: r.secret, commandId: r.commandId };
      }),
    updateWebhook: (id, edit) => asAdmin(() => services.updateWebhook(ctx, { ...edit, id })),
    deleteWebhook: (id) => asAdmin(() => services.deleteWebhook(ctx, { id })),
    listWebhookDeliveries: (id, limit) =>
      asAdmin(() =>
        services.listWebhookDeliveries(ctx, limit === undefined ? { id } : { id, limit }),
      ),
    pingWebhook: (id) => asAdmin(() => services.pingWebhook(ctx, { id })),

    async systemUpdate(dealId, patch) {
      const result = await call(() => services.updateDeal(system, { ...patch, id: dealId }));
      return { skipped: result.skipped ?? [] };
    },

    events() {
      return clone(db.orgs.get(orgId)?.events ?? []);
    },
  };
}
