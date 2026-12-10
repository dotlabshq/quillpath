// Realm mode (AUTH_MODE=realm): identity from quillpath's baseworks realm (decision 79).
//
// Every caller goes through `requireAuth` (@baseworks/auth 2.3): a person's realm JWT is
// verified there, and a `bwt_` API token (a person's token, an agent's or an organization key)
// is exchanged by auth-service for a short realm token. quillpath reads who is acting from the
// verified principal (`human`, `agent`, `machine`; a `service` is refused) and never looks a
// token up itself. The org comes from `resolveOrgContext` with X-Org-Id; what the caller may do
// is org-service's answer for that realm token (`permissions`, decision 70), kept 30 s under
// `credentialKey(principal)`, so a read-only token or an agent never shares a person's answer.
// The same realm token is what goes on to org-service and the contact directory.
//
// An org a caller cannot see is 403, never 404, so the answer does not reveal which orgs exist.
// The verifiers are injected so the logic here is tested without a realm.

import { credentialKey, type Principal as RealmPrincipal } from "@baseworks/auth/principal";
import { permissionReader, type OrgClient } from "@baseworks/org";
import type { Context } from "hono";
import type { ContactDirectory, Teammate, TeammateDirectory } from "@quillpath/core";
import {
  normaliseScopes,
  teammateRole,
  type Authenticator,
  type AuthOutcome,
  type OrgRole,
  type Principal,
} from "../principal.ts";

/** What `requireAuth` establishes (@baseworks/auth/hono), narrowed to what we use. */
export interface Authenticated {
  principal: RealmPrincipal;
  /** The realm token to forward: the JWT itself, or what an API token was exchanged for. */
  token: string;
  auth: {
    user_id: string;
    token_type: "user" | "service" | "assistant" | "machine";
    org_id?: string;
  };
}

/** `resolveOrgContext`'s answer (@baseworks/org/hono), narrowed to what we use. */
export type OrgResolution =
  | { ok: true; org_id: string; org_role: OrgRole | "service" }
  | { ok: false; status: 400 | 403 | 404 | 502; error: string; message: string };

export interface RealmVerifiers {
  /** `requireAuth`: null when the token is refused; throws when the realm cannot answer. */
  authenticate(c: Context): Promise<Authenticated | null>;
  resolveOrg(input: {
    bearer: string;
    auth: Authenticated["auth"];
    orgRef: string | undefined;
  }): Promise<OrgResolution>;
  /** The org's members, read with the caller's realm token. */
  members(orgId: string, bearer: string): Promise<Teammate[]>;
  /**
   * One user, read with the api's service identity: their org role and name; null when they
   * are not a member. For callers that cannot list members (organization keys).
   */
  member(orgId: string, userId: string): Promise<Teammate | null>;
  /** A member by email address, with the api's service identity (mail routing, decision 83). */
  memberByEmail?(orgId: string, email: string): Promise<Teammate | null>;
  /** org-service's permission set for quillpath in `orgId`, about whoever `bearer` is. */
  permissions(input: { orgId: string; bearer: string }): ReturnType<OrgClient["permissions"]>;
  /**
   * Companies and people in the contact directory (decision 76), reached with the caller's
   * realm token. Undefined when the directory is not configured.
   */
  contacts?(orgId: string, bearer: string): ContactDirectory | undefined;
  /** The org's display name for `/v1/session` and `whoami`; undefined when it cannot be read. */
  orgName?(orgId: string, bearer: string): Promise<string | undefined>;
}

export const KEY_CACHE_TTL_MS = 30_000;

const ORG_ROLES: readonly string[] = ["owner", "admin", "member", "viewer"];
const isOrgRole = (r: unknown): r is OrgRole => typeof r === "string" && ORG_ROLES.includes(r);

const refuse = (
  status: 400 | 401 | 403 | 502 | 503,
  code: "invalid" | "unauthenticated" | "forbidden" | "org_required" | "upstream" | "unavailable",
  message: string,
): AuthOutcome => ({ ok: false, status, code, message });
const noAccess = () => refuse(403, "forbidden", "You have no access to this org");

export interface RealmOptions {
  now?: () => number;
}

/** How quillpath records and describes the realm's principal. */
function describe(
  p: RealmPrincipal,
  userId: string,
): Pick<Principal, "actor" | "actorType" | "person" | "via"> {
  if (p.kind === "human")
    return p.via === "session"
      ? { actor: userId, actorType: "user", person: userId, via: "jwt" }
      : { actor: userId, actorType: "api_key", person: userId, via: "token" };
  if (p.kind === "agent")
    return {
      actor: p.id,
      actorType: "api_key",
      person: p.on_behalf_of?.replace(/^user:/, "") ?? null,
      via: (p.via as string) === "oauth" ? "oauth" : "token",
    };
  return { actor: p.credential_id ?? p.id, actorType: "api_key", person: null, via: "org_key" };
}

export function realmAuthenticator(v: RealmVerifiers, options: RealmOptions = {}): Authenticator {
  const now = options.now ?? Date.now;
  const memo = new Map<string, { value: unknown; until: number }>();
  const perms = permissionReader({ ttl_seconds: KEY_CACHE_TTL_MS / 1000, now });

  async function cached<T>(key: string, f: () => Promise<T>): Promise<T> {
    const hit = memo.get(key);
    if (hit && hit.until > now()) return hit.value as T;
    const value = await f();
    memo.set(key, { value, until: now() + KEY_CACHE_TTL_MS });
    return value;
  }

  // A person or their agent reads the member list with its own token (cached per credential).
  // An organization key cannot; it checks one user at a time with the api's identity
  // (decision 59).
  const directoryFor = (p: RealmPrincipal, bearer: string): TeammateDirectory => {
    if (p.kind !== "machine") {
      const list = (orgId: string) =>
        cached(`members:${credentialKey(p)}:${orgId}`, () => v.members(orgId, bearer));
      return {
        list,
        member: async (orgId, userId) => (await list(orgId)).find((t) => t.id === userId) ?? null,
        byEmail: async (orgId, email) =>
          (await list(orgId)).find((t) => t.email?.toLowerCase() === email.toLowerCase()) ?? null,
      };
    }
    return {
      list: async () => null,
      member: (orgId, userId) => cached(`member:${orgId}:${userId}`, () => v.member(orgId, userId)),
      byEmail: (orgId, email) =>
        cached(`member-email:${orgId}:${email.toLowerCase()}`, async () =>
          v.memberByEmail ? v.memberByEmail(orgId, email) : null,
        ),
    };
  };

  // Asked only after the caller is known to be in the org. A failure leaves the name out.
  async function nameOf(orgId: string, bearer: string): Promise<string | undefined> {
    if (!v.orgName) return undefined;
    try {
      return await cached(`name:${orgId}`, () => v.orgName!(orgId, bearer));
    } catch {
      return undefined;
    }
  }

  return async (c) => {
    if (!(c.req.header("Authorization") ?? "").trim())
      return refuse(401, "unauthenticated", "Authorization: Bearer is required");
    const orgRef = c.req.header("X-Org-Id") || undefined;
    try {
      const who = await v.authenticate(c);
      if (!who) return refuse(401, "unauthenticated", "The token is invalid, expired or revoked");
      const p = who.principal;
      if (p.kind === "service")
        return refuse(403, "forbidden", "Service tokens are not accepted here");

      // A credential bound to an org (an organization key) is for that org when none is named.
      const r = await v.resolveOrg({
        bearer: who.token,
        auth: who.auth,
        orgRef: orgRef ?? p.org_id,
      });
      if (!r.ok) {
        if (r.error === "org_required") return refuse(400, "org_required", "X-Org-Id is required");
        if (r.status === 502) return refuse(502, "upstream", "The org service is unavailable");
        return noAccess();
      }
      if (p.org_id && p.org_id !== r.org_id) return noAccess();
      const scopes = p.access ? normaliseScopes(p.access) : normaliseScopes(["write"]);
      if (scopes.length === 0)
        return refuse(403, "forbidden", "The key has no read or write scope");

      const permissions = await perms.read(`${credentialKey(p)}:${r.org_id}`, () =>
        v.permissions({ orgId: r.org_id, bearer: who.token }),
      );
      const role = isOrgRole(permissions.role)
        ? permissions.role
        : isOrgRole(r.org_role)
          ? r.org_role
          : isOrgRole(p.role)
            ? p.role
            : undefined;
      if (!role) return noAccess();

      const principal: Principal = {
        ...describe(p, who.auth.user_id),
        orgId: r.org_id,
        role,
        scopes,
        permissions,
      };
      const outcome: Extract<AuthOutcome, { ok: true }> = {
        ok: true,
        principal,
        directory: directoryFor(p, who.token),
      };
      const contacts = v.contacts?.(r.org_id, who.token);
      if (contacts) outcome.contacts = contacts;
      const name = await nameOf(r.org_id, who.token);
      if (name !== undefined) outcome.workspaceName = name;
      return outcome;
    } catch (err) {
      console.warn(`api: realm verification failed (${(err as Error).name})`);
      return refuse(502, "upstream", "The realm is unavailable");
    }
  };
}

/** Org service member → core teammate. */
export function memberToTeammate(m: {
  user_id: string;
  role: OrgRole;
  name?: string;
  email?: string;
}): Teammate {
  const t: Teammate = {
    id: m.user_id,
    name: m.name ?? m.email ?? m.user_id,
    role: teammateRole(m.role),
  };
  if (m.email) t.email = m.email;
  return t;
}
