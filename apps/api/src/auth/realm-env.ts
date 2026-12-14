// The real realm verifiers, from the environment:
//
//   AUTH_JWKS_URI, AUTH_ISSUER, AUTH_AUDIENCE   read by requireAuth (@baseworks/auth/hono)
//   ORG_SERVICE_URL                             org service (its API is <url>/api): org context, roles, members
//   IAM_SERVICE_URL                             iam service (API <url>/api, verify at <url>/_)
//   AUTH_URL                                    auth-service's API
//   QUILLPATH_API_AUTH_SECRET                   the api's auth client secret (a flect secret)
//   CUSTOMERS_SERVICE_URL                       optional: companies and people live there (decision 73)
//
// An unset ORG_, IAM_ or CUSTOMERS_SERVICE_URL falls back to the service's name,
// http://<name>:3000: Flect resolves a scope's services by their flect.toml key (RFC-0023) and
// compose by the service name. An explicit address always wins; set but empty turns iam or
// customers off (org is required and takes its name). Realm mode only.
//
// Without the service identity (IAM_SERVICE_URL, AUTH_URL, the secret) bwt_
// keys are refused with 503 and JWTs still work. Never give the api
// JWT_SECRET: anyone holding it could mint tokens.

import { requireAuth } from "@baseworks/auth/hono";
import { serviceToken } from "@baseworks/auth/service-token";
import { IamError, createIamClient } from "@baseworks/iam";
import { OrgError, createOrgClient } from "@baseworks/org";
import { resolveOrgContext } from "@baseworks/org/hono";
import type { Context } from "hono";
import { customersDirectory } from "../contacts.ts";
import type { OAuthMcpConfig } from "../mcp-oauth.ts";
import { HttpError } from "../errors.ts";
import { APP_NAME, manifest } from "../manifest.ts";
import type { OrgRole } from "../principal.ts";
import { memberToTeammate, type Authenticated, type RealmVerifiers } from "./realm.ts";

export const API_CLIENT_ID = "quillpath-api";

export interface RealmEnv {
  AUTH_JWKS_URI?: string | undefined;
  AUTH_ISSUER?: string | undefined;
  AUTH_AUDIENCE?: string | undefined;
  ORG_SERVICE_URL?: string | undefined;
  IAM_SERVICE_URL?: string | undefined;
  AUTH_URL?: string | undefined;
  QUILLPATH_API_AUTH_SECRET?: string | undefined;
  JWT_SECRET?: string | undefined;
  CUSTOMERS_SERVICE_URL?: string | undefined;
}

/** A service's address: explicit when set, else http://<name>:<port>; empty is off when optional. */
export function serviceUrl(
  value: string | undefined,
  name: string,
  { optional = false, port = 3000 }: { optional?: boolean; port?: number } = {},
): string | undefined {
  if (value === undefined) return `http://${name}:${port}`;
  const v = value.trim().replace(/\/+$/, "");
  if (v === "") return optional ? undefined : `http://${name}:${port}`;
  return v;
}

/** The realm env with the service addresses resolved (RFC-0023 names as the fallback). */
export function withServiceDefaults<E extends RealmEnv>(env: E): E & RealmEnv {
  return {
    ...env,
    ORG_SERVICE_URL: serviceUrl(env.ORG_SERVICE_URL, "org"),
    IAM_SERVICE_URL: serviceUrl(env.IAM_SERVICE_URL, "iam", { optional: true }),
    CUSTOMERS_SERVICE_URL: serviceUrl(env.CUSTOMERS_SERVICE_URL, "customers", { optional: true }),
  };
}

/** org-service's API base from its address: `<ORG_SERVICE_URL>/api`. */
export function orgApiBase(serviceUrl: string): string {
  return `${serviceUrl.replace(/\/+$/, "")}/api`;
}

/**
 * iam-service's mounts from its address (iam 0.5, baseworks ADR 0003): the API
 * at `<IAM_SERVICE_URL>/api` (tokens, users) and the internal router at `/_`,
 * where `/tokens/verify` lives. The client appends paths to one base, so each
 * mount gets its own client.
 */
export function iamBases(serviceUrl: string): { api: string; internal: string } {
  const root = serviceUrl.replace(/\/+$/, "");
  return { api: `${root}/api`, internal: `${root}/_` };
}

/** Retries a read once on a 5xx or network error. Never for writes. */
async function readOnce<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const transient =
      e instanceof IamError || e instanceof OrgError ? e.status >= 500 : e instanceof TypeError;
    if (!transient) throw e;
    await new Promise((r) => setTimeout(r, 200));
    return fn();
  }
}

/** "OrgError 403" for a log line: the error's name and upstream status, never its body. */
export function upstreamSummary(e: unknown): string {
  const name = e instanceof Error ? e.name : "Error";
  return e instanceof IamError || e instanceof OrgError ? `${name} ${e.status}` : name;
}

const ROLES: readonly string[] = ["owner", "admin", "member", "viewer"];

/**
 * Sends quillpath's manifest to org-service as the api's own service identity
 * (`POST <org>/_/apps/register`; org lets `quillpath-api` speak for `quillpath` with
 * `ORG_APP_REGISTRARS`). Registering makes org's record equal to the manifest.
 * Undefined without the service identity.
 */
export function manifestRegistrar(
  given: RealmEnv,
  origin: string,
): (() => Promise<void>) | undefined {
  const env = withServiceDefaults(given);
  if (!env.ORG_SERVICE_URL || !env.AUTH_URL || !env.QUILLPATH_API_AUTH_SECRET) return undefined;
  const baseUrl = orgApiBase(env.ORG_SERVICE_URL);
  const token = serviceToken({
    authUrl: env.AUTH_URL,
    clientId: API_CLIENT_ID,
    clientSecret: env.QUILLPATH_API_AUTH_SECRET,
  });
  return async () => {
    await createOrgClient({ baseUrl, token: await token() }).registerApp(manifest(origin));
  };
}

export function realmVerifiersFromEnv(given: RealmEnv): RealmVerifiers {
  const env = withServiceDefaults(given);
  if (env.JWT_SECRET)
    throw new Error("Do not give the api JWT_SECRET (anyone could mint tokens); use AUTH_JWKS_URI");
  if (!env.AUTH_JWKS_URI) throw new Error("AUTH_MODE=realm needs AUTH_JWKS_URI");
  if (!env.ORG_SERVICE_URL) throw new Error("AUTH_MODE=realm needs ORG_SERVICE_URL");
  // requireAuth checks a token's iss and aud only when these are set: unset, it would take an
  // MCP-audience OAuth token or another realm's token (security review L2).
  if (!env.AUTH_ISSUER) throw new Error("AUTH_MODE=realm needs AUTH_ISSUER");
  if (!env.AUTH_AUDIENCE) throw new Error("AUTH_MODE=realm needs AUTH_AUDIENCE");
  // org-service itself, no gateway in between: name its API mount (org 0.9, baseworks ADR 0003 §4).
  const orgUrl = orgApiBase(env.ORG_SERVICE_URL);

  const service =
    env.IAM_SERVICE_URL && env.AUTH_URL && env.QUILLPATH_API_AUTH_SECRET
      ? {
          iam: iamBases(env.IAM_SERVICE_URL),
          token: serviceToken({
            authUrl: env.AUTH_URL,
            clientId: API_CLIENT_ID,
            clientSecret: env.QUILLPATH_API_AUTH_SECRET,
          }),
        }
      : null;
  if (!service) console.warn("api: no service identity; bwt_ keys are refused");

  const orgAsService = async () => {
    if (!service) throw new Error("no service identity");
    return createOrgClient({ baseUrl: orgUrl, token: await service.token() });
  };

  const customersUrl = env.CUSTOMERS_SERVICE_URL;
  if (customersUrl)
    console.warn("api: companies and people are read from and written to the contact directory");

  if (!env.AUTH_URL)
    console.warn("api: no AUTH_URL; bwt_ API tokens cannot be exchanged and are refused");

  return {
    ...(customersUrl
      ? {
          contacts: (orgId: string, bearer: string) =>
            customersDirectory({ serviceUrl: customersUrl, bearer, orgId }),
        }
      : {}),

    async authenticate(c: Context) {
      // requireAuth verifies a realm JWT, or exchanges a bwt_ API token at auth-service
      // (AUTH_URL) for a short realm token; it answers 401/502 itself when it cannot.
      let who: Authenticated | null = null;
      const refused = await requireAuth(c, async () => {
        const auth = c.get("auth");
        who = {
          principal: c.get("principal"),
          token: c.get("realm_token"),
          auth: {
            user_id: auth.user_id,
            token_type: auth.token_type,
            ...(auth.org_id ? { org_id: auth.org_id } : {}),
          },
        };
      });
      if (!who && refused && refused.status >= 500)
        throw new Error(`auth-service answered ${refused.status}`);
      return who;
    },

    async resolveOrg({ bearer, auth, orgRef }) {
      return resolveOrgContext({ base_url: orgUrl }, { bearer, auth, orgRef });
    },

    async permissions({ orgId, bearer }) {
      // org decides from whoever the realm token names: a person, their agent or a key.
      const client = createOrgClient({ baseUrl: orgUrl, token: bearer });
      return readOnce(() => client.permissions({ app: APP_NAME, scope_id: orgId }));
    },

    async orgName(orgId, bearer) {
      const client = createOrgClient({ baseUrl: orgUrl, token: bearer });
      return (await readOnce(() => client.getOrg(orgId))).name;
    },

    async members(orgId, bearer) {
      try {
        const client = createOrgClient({ baseUrl: orgUrl, token: bearer });
        return (await readOnce(() => client.listMembers(orgId))).map(memberToTeammate);
      } catch (e) {
        // An empty list then refuses owner assignment rather than guessing.
        console.warn(`api: could not list members of ${orgId} (${upstreamSummary(e)})`);
        return [];
      }
    },

    async memberByEmail(orgId, email) {
      if (!service) return null;
      try {
        const iam = createIamClient({ baseUrl: service.iam.api, token: await service.token() });
        const user = await readOnce(() => iam.lookupByEmail(email));
        return user?.id ? await this.member(orgId, user.id) : null;
      } catch (e) {
        if (e instanceof IamError && e.status === 404) return null;
        if (e instanceof HttpError) throw e;
        console.warn(`api: could not look a member up by email (${upstreamSummary(e)})`);
        throw new HttpError("upstream", "The realm could not say who this address is");
      }
    },

    async member(orgId, userId) {
      if (!service) throw new HttpError("unavailable", "The api has no service identity");
      try {
        const { role } = await readOnce(async () =>
          (await orgAsService()).effectiveRole(orgId, userId),
        );
        if (!ROLES.includes(role)) return null;
        const iam = createIamClient({ baseUrl: service.iam.api, token: await service.token() });
        const [user] = await readOnce(() => iam.resolveUsers([userId]));
        const m: Parameters<typeof memberToTeammate>[0] = {
          user_id: userId,
          role: role as OrgRole,
        };
        if (user?.name) m.name = user.name;
        if (user?.email) m.email = user.email;
        return memberToTeammate(m);
      } catch (e) {
        if (e instanceof HttpError) throw e;
        console.warn(`api: could not check member ${userId} of ${orgId} (${upstreamSummary(e)})`);
        throw new HttpError("upstream", "The realm could not say who this user is");
      }
    },
  };
}

/**
 * MCP sign-in through OAuth (decision 85), when MCP_PUBLIC_URL is set: this endpoint's public
 * URL (`https://<host>/v1/mcp`), the realm's issuer, and the api's own identity for the
 * exchange (auth lists `quillpath-api` in AUTH_OAUTH_EXCHANGERS and the URL in
 * AUTH_MCP_RESOURCES). Undefined when MCP_PUBLIC_URL is not set; an error when it is set and
 * the rest is missing.
 */
export function mcpOAuthFromEnv(
  given: RealmEnv & {
    MCP_PUBLIC_URL?: string | undefined;
    AUTH_ISSUER?: string | undefined;
  },
): OAuthMcpConfig | undefined {
  const env = withServiceDefaults(given);
  if (!env.MCP_PUBLIC_URL) return undefined;
  if (!env.AUTH_ISSUER || !env.AUTH_URL || !env.QUILLPATH_API_AUTH_SECRET)
    throw new Error(
      "MCP_PUBLIC_URL needs AUTH_ISSUER, AUTH_URL and QUILLPATH_API_AUTH_SECRET (the exchange)",
    );
  return {
    resource: env.MCP_PUBLIC_URL,
    issuer: env.AUTH_ISSUER,
    authUrl: env.AUTH_URL,
    serviceToken: serviceToken({
      authUrl: env.AUTH_URL,
      clientId: API_CLIENT_ID,
      clientSecret: env.QUILLPATH_API_AUTH_SECRET,
    }),
    directory: Boolean(env.CUSTOMERS_SERVICE_URL),
  };
}
