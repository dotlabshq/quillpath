// Extensions (@baseworks/extensions): modules the operator's env names in APP_EXTENSIONS,
// loaded at startup. quillpath itself has none and needs none; with the env empty every hook
// below is a no-op. The hosted product adds its own parts this way.
//
// The four points, each in one place:
//   before  runOperation (operations.ts), which REST, MCP and the OAuth tools all pass
//   events  core's onCommit (app.ts), after a command's transaction committed
//   routes  /v1/x, after authentication (app.ts)
//   menu    the session answer (rest.ts GET /v1/session)
//
//   APP_EXTENSIONS           comma-separated module paths; empty: none
//   APP_EXTENSIONS_REQUIRED  names that must load, or the api does not start
//   EXT_<NAME>_<KEY>         an extension's own settings (read by the extension)

import {
  loadExtensions,
  type BaseContext,
  type Extension,
  type Extensions,
  type MenuEntry,
  type Principal as ExtPrincipal,
} from "@baseworks/extensions";
import {
  EVENT_TYPES,
  undoInput,
  updateDealInput,
  upsertDealsInput,
  type DomainEvent,
  type OrgStore,
  type TeammateDirectory,
} from "@quillpath/core";
import { forOrg, type Database } from "@quillpath/db";
import { OPERATIONS } from "./operations.ts";
import { authorize, type Principal } from "./principal.ts";

/** What an extension may ask quillpath, read-only. Writes go through the API like anyone's. */
export interface ExtensionServices {
  /** The organization's name, as the realm gave it, when known. */
  orgName(): string | undefined;
  /** Live deals not won or lost. */
  openDealCount(): Promise<number>;
  /**
   * In a guard: how many deals the operation about to run would open (a new deal, or a won,
   * lost or archived one moved back to an open stage). A count, not a rule: 0 for the rest.
   */
  opensDeals(): Promise<number>;
  /**
   * The email of the person making this request, when a person signed in as themself makes it
   * (not a key or an agent) and the realm knows their address. Billing sends it to driptab, which
   * mails the order confirmation to whoever ordered.
   */
  callerEmail(): Promise<string | undefined>;
}

/** The hooks bound to one request: a fresh base context, as the package asks. */
export interface RequestExtensions {
  base: BaseContext;
  before(operation: string, input: unknown): Promise<void>;
  emit(events: readonly DomainEvent[]): void;
  menu(): Promise<MenuEntry[]>;
}

interface Extra {
  workspaceName: string | undefined;
  /** The person signed in as themself, else null. */
  person: string | null;
  directory: TeammateDirectory | undefined;
  pending?: { operation: string; input: unknown };
}
const extra = new WeakMap<BaseContext, Extra>();

const OPEN = new Set(["new", "talking", "proposal"]);
const isOpen = (d: { stage?: string; archivedAt?: string } | undefined | null) =>
  !!d && !d.archivedAt && OPEN.has(d.stage ?? "new");
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/**
 * How many deals `operation` with `input` would open in this org, read before it runs. The input
 * is checked with core's own schema first (security review B4): input core would refuse opens
 * nothing, and no lookup runs for it.
 */
export async function opensDeals(
  store: OrgStore,
  operation: string,
  input: unknown,
): Promise<number> {
  const schema =
    operation === "update_deal"
      ? updateDealInput
      : operation === "upsert_deals"
        ? upsertDealsInput
        : operation === "undo"
          ? undoInput
          : undefined;
  if (schema && !schema.safeParse(input).success) return 0;
  const i = obj(input);
  switch (operation) {
    case "create_deal":
      return 1;
    case "update_deal": {
      if (typeof i["stage"] !== "string" || !OPEN.has(i["stage"])) return 0;
      const deal = typeof i["id"] === "string" ? await store.get("deal", i["id"]) : undefined;
      return deal && !isOpen(deal) ? 1 : 0;
    }
    case "upsert_deals": {
      let n = 0;
      for (const item of Array.isArray(i["items"]) ? i["items"] : []) {
        const it = obj(item);
        const ext = obj(it["external"]);
        const id =
          typeof ext["system"] === "string" && typeof ext["id"] === "string"
            ? await store.findExternalId("deal", ext["system"], ext["id"])
            : undefined;
        const deal = id ? await store.get("deal", id) : undefined;
        const stage = typeof it["stage"] === "string" ? it["stage"] : undefined;
        if (!deal) n += !stage || OPEN.has(stage) ? 1 : 0;
        else if (!isOpen(deal) && stage && OPEN.has(stage)) n += 1;
      }
      return n;
    }
    case "undo": {
      // Undo writes each deal's `before` back: count those that come back open.
      if (typeof i["commandId"] !== "string") return 0;
      const seen = new Set<string>();
      let n = 0;
      for (const e of await store.eventsForCommand(i["commandId"])) {
        if (e.entityType !== "deal" || seen.has(e.entityId)) continue;
        seen.add(e.entityId);
        const before = e.before as Parameters<typeof isOpen>[0];
        if (isOpen(before) && !isOpen(await store.get("deal", e.entityId))) n += 1;
      }
      return n;
    }
    default:
      return 0;
  }
}

export async function extensionsFromEnv(
  env: Record<string, string | undefined>,
  db: Database,
  /** Already-imported extensions (tests). */
  loaded: Extension<ExtensionServices>[] = [],
): Promise<Extensions<ExtensionServices>> {
  return loadExtensions<ExtensionServices>({
    modules: env["APP_EXTENSIONS"],
    extensions: loaded,
    env,
    required: env["APP_EXTENSIONS_REQUIRED"],
    api_version: 1,
    points: {
      operations: OPERATIONS.map((o) => o.name),
      events: [...EVENT_TYPES],
      // `status`: a badge in the app's top bar; its href answers { text, cta?, href? }.
      placements: ["main", "settings", "account", "status"],
    },
    services: (_name, base) => ({
      orgName: () => extra.get(base)?.workspaceName,
      openDealCount: async () => {
        const c = await forOrg(db, base.org.id).stageCounts();
        return c.new + c.talking + c.proposal;
      },
      opensDeals: async () => {
        const pending = extra.get(base)?.pending;
        return pending ? opensDeals(forOrg(db, base.org.id), pending.operation, pending.input) : 0;
      },
      callerEmail: async () => {
        const x = extra.get(base);
        if (!x?.person || !x.directory) return undefined;
        try {
          return (await x.directory.member(base.org.id, x.person))?.email || undefined;
        } catch {
          return undefined; // the realm did not answer: the extension carries on without it
        }
      },
    }),
  });
}

/** ADR 0004's names for who is calling. */
export function extensionPrincipal(p: Principal): ExtPrincipal {
  const kind =
    p.via === "org_key"
      ? "machine"
      : p.via === "oauth" || p.via === "token" || p.actorType === "mcp"
        ? "agent"
        : "human";
  const prefix = kind === "machine" ? "key" : kind === "agent" ? "agent" : "user";
  return { kind, actor: `${prefix}:${p.actor}`, actor_id: p.actor, role: p.role };
}

export function forRequest(
  extensions: Extensions<ExtensionServices> | undefined,
  p: Principal,
  workspaceName: string | undefined,
  directory?: TeammateDirectory,
): RequestExtensions {
  const base: BaseContext = {
    org: { id: p.orgId },
    principal: extensionPrincipal(p),
    can: (action) => authorize(p, action as never).ok,
  };
  const own = {
    workspaceName,
    // Only a person signed in as themself: an agent acting for them is not the one ordering.
    person: p.actorType === "user" && (p.via === "jwt" || p.via === "dev") ? p.person : null,
    directory,
  };
  extra.set(base, own);
  if (!extensions || extensions.list().length === 0)
    return { base, before: async () => {}, emit: () => {}, menu: async () => [] };
  return {
    base,
    before: (operation, input) => {
      extra.set(base, { ...own, pending: { operation, input } });
      return extensions.before(operation, base);
    },
    emit: (events) =>
      extensions.emit(
        events.map((e) => ({ ...e, type: e.action })),
        base,
      ),
    menu: () => extensions.menu(base),
  };
}
