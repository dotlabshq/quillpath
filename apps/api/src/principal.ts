// Who is calling, in which org, and what org-service says they may do. One
// `authenticate()` middleware produces a Principal for every request (dev mode
// or realm mode, see auth/), with the permission set org decided for it;
// `authorize()` tests an action against that set. quillpath holds no rules of its
// own (decision 70): the manifest is in manifest.ts, the decision is org's.

import type { RequestExtensions } from "./extensions.ts";
import { can, type PermissionSet } from "@baseworks/core/permissions";
import type { Context, MiddlewareHandler } from "hono";
import type {
  ActorType,
  ContactDirectory,
  Role as TeammateRole,
  Services,
  TeammateDirectory,
} from "@quillpath/core";
import { errorBody, type HttpErrorCode } from "./errors.ts";
import type { Action } from "./manifest.ts";

/** Org roles from the baseworks org service (architecture §2). */
export type OrgRole = "owner" | "admin" | "member" | "viewer";
export type Scope = "read" | "write";

export interface Principal {
  /** Recorded as the event's actor: a user id, or the API key's token id. */
  actor: string;
  /** `mcp` is set by the MCP transport on top of the authenticated principal. */
  actorType: Exclude<ActorType, "system">;
  /** The canonical org id: the tenant. */
  orgId: string;
  /** For showing and for the teammate directory; never for deciding. */
  role: OrgRole;
  /** What the credential is limited to, as iam says; org takes it into account. */
  scopes: Scope[];
  /** The person behind the call; null for an org-owned API key. */
  person: string | null;
  /** How the caller proved who they are; `oauth` is an agent a person connected by signing in (decision 85). */
  via: "dev" | "jwt" | "token" | "org_key" | "oauth";
  /** What org-service says this principal may do in this org (`can()` tests it). */
  permissions: PermissionSet;
}

export type AuthOutcome =
  | {
      ok: true;
      principal: Principal;
      directory: TeammateDirectory;
      workspaceName?: string;
      /** Where companies and people are written, when the contact directory is configured. */
      contacts?: ContactDirectory;
    }
  | { ok: false; status: 400 | 401 | 403 | 502 | 503; code: HttpErrorCode; message: string };

/** Turns a request into a principal, or a refusal. Dev and realm modes implement it. */
export type Authenticator = (c: Context) => Promise<AuthOutcome>;

export interface AppVariables {
  principal: Principal;
  directory: TeammateDirectory;
  workspaceName: string | undefined;
  contacts: ContactDirectory | undefined;
  /** Core services for this request, over the principal's directory. */
  services: Services;
  /** Extensions' hooks for this request (none loaded: no-ops). */
  ext: RequestExtensions;
}
export type AppEnv = { Variables: AppVariables };

/** The one authentication middleware. Sets `principal` and `directory`, or answers 4xx/5xx. */
export function authenticate(auth: Authenticator): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const outcome = await auth(c);
    if (!outcome.ok) return c.json(errorBody(outcome.code, outcome.message), outcome.status);
    c.set("principal", outcome.principal);
    c.set("directory", outcome.directory);
    c.set("workspaceName", outcome.workspaceName);
    c.set("contacts", outcome.contacts);
    await next();
  };
}

// ---- permissions ---------------------------------------------------------------

export type { Action } from "./manifest.ts";

export type Decision = { ok: true } | { ok: false; message: string };

/** May the principal do this? Only when org's permission set names it. */
export function authorize(p: Principal, action: Action): Decision {
  return can(p.permissions, action)
    ? { ok: true }
    : { ok: false, message: `This needs the ${action} permission, which you do not have here` };
}

/** baseworks role → the role core's Teammate carries. */
export function teammateRole(role: OrgRole): TeammateRole {
  return role === "viewer" ? "read_only" : role === "member" ? "member" : "admin";
}

/** `write` implies `read`; anything else a token carries is ignored. */
export function normaliseScopes(scopes: readonly string[]): Scope[] {
  const out = new Set<Scope>();
  for (const s of scopes) {
    if (s === "write") out.add("write").add("read");
    if (s === "read") out.add("read");
  }
  return [...out].sort() as Scope[];
}
