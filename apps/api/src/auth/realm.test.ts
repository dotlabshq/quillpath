// Realm mode with the verifiers stubbed: no realm is running. `authenticate` stands in for
// requireAuth (a realm JWT, or a bwt_ token auth-service exchanged), and `permissions` for
// org-service deciding from whoever the realm token names.

import type { Principal as RealmPrincipal } from "@baseworks/auth/principal";
import type { Context } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../errors.ts";
import { testApi, type TestApi } from "../testing.ts";
import { authFromEnv, authModeOf } from "./index.ts";
import type { OrgRole } from "../principal.ts";
import { devPermissionSet } from "./dev-permissions.ts";
import { realmVerifiersFromEnv, serviceUrl, withServiceDefaults } from "./realm-env.ts";
import {
  KEY_CACHE_TTL_MS,
  realmAuthenticator,
  type Authenticated,
  type RealmVerifiers,
} from "./realm.ts";

const ORG = "org_canonical";

/** Bearer → who the realm says it is. Exchanged API tokens arrive as realm tokens `rt_…`. */
const WHO: Record<string, { p: RealmPrincipal; user_id: string; role: OrgRole | "none" }> = {
  session: {
    p: { kind: "human", id: "usr_ada", actor: "user:usr_ada", via: "session" },
    user_id: "usr_ada",
    role: "admin",
  },
  ada_read: {
    p: {
      kind: "human",
      id: "usr_ada",
      actor: "user:usr_ada",
      via: "token",
      access: ["read"],
      credential_id: "tok_r",
    },
    user_id: "usr_ada",
    role: "admin",
  },
  agent: {
    p: {
      kind: "agent",
      id: "agt_dev",
      actor: "agent:dev@ada",
      via: "token",
      on_behalf_of: "user:usr_ada",
      credential_id: "tok_a",
    },
    user_id: "agt_dev",
    role: "admin",
  },
  key_write: {
    p: {
      kind: "machine",
      id: "key_w",
      actor: "machine:ci@acme",
      via: "key",
      org_id: ORG,
      access: ["read", "write"],
      role: "member",
      credential_id: "tok_w",
    },
    user_id: "key_w",
    role: "member",
  },
  key_none: {
    p: {
      kind: "machine",
      id: "key_n",
      actor: "machine:x@acme",
      via: "key",
      org_id: ORG,
      access: [],
      role: "member",
      credential_id: "tok_n",
    },
    user_id: "key_n",
    role: "member",
  },
  key_elsewhere: {
    p: {
      kind: "machine",
      id: "key_o",
      actor: "machine:o@globex",
      via: "key",
      org_id: "org_globex",
      role: "member",
      credential_id: "tok_o",
    },
    user_id: "key_o",
    role: "member",
  },
  stranger: {
    p: { kind: "human", id: "usr_eve", actor: "user:usr_eve", via: "session" },
    user_id: "usr_eve",
    role: "none",
  },
  service: {
    p: { kind: "service", id: "billing", actor: "service:billing", via: "client" },
    user_id: "billing",
    role: "none",
  },
};

const bearer = (c: Context) =>
  (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();

function stubs() {
  const v = {
    authenticate: vi.fn(async (c: Context): Promise<Authenticated | null> => {
      const w = WHO[bearer(c)];
      if (!w) return null;
      return {
        principal: w.p,
        token: bearer(c),
        auth: { user_id: w.user_id, token_type: w.p.kind === "machine" ? "machine" : "user" },
      };
    }),
    resolveOrg: vi.fn(
      async ({ orgRef, bearer: b }: { orgRef: string | undefined; bearer: string }) => {
        const w = WHO[b]!;
        const ref = orgRef ?? w.p.org_id;
        if (!ref)
          return { ok: false as const, status: 400 as const, error: "org_required", message: "" };
        if (ref !== "acme" && ref !== ORG)
          return { ok: false as const, status: 404 as const, error: "org_not_found", message: "" };
        if (w.role === "none")
          return { ok: false as const, status: 404 as const, error: "org_not_found", message: "" };
        return { ok: true as const, org_id: ORG, org_role: w.role };
      },
    ),
    // Stands in for org-service: the token's principal decides, with its own access and role.
    permissions: vi.fn(async ({ orgId, bearer: b }: { orgId: string; bearer: string }) => {
      const w = WHO[b]!;
      const p = w.p;
      const kind = p.kind === "machine" ? "org_key" : p.via === "session" ? "session" : "token";
      return devPermissionSet(orgId, w.role as OrgRole, {
        kind,
        scopes: (p.access ?? ["read", "write"]) as ("read" | "write")[],
      });
    }),
    members: vi.fn(async () => [
      { id: "usr_ada", name: "Ada", role: "admin" as const },
      { id: "usr_bo", name: "Bo", role: "member" as const },
    ]),
    member: vi.fn(async (orgId: string, userId: string) =>
      orgId !== ORG
        ? null
        : userId === "usr_ada"
          ? { id: "usr_ada", name: "Ada", role: "admin" as const }
          : userId === "usr_bo"
            ? { id: "usr_bo", name: "Bo", role: "member" as const }
            : null,
    ),
    orgName: vi.fn(async (orgId: string) => (orgId === ORG ? "Acme Studio" : undefined)),
  } satisfies RealmVerifiers;
  return v;
}

let api: TestApi;
let v: ReturnType<typeof stubs>;
let clock = 0;
beforeEach(async () => {
  clock = 1_000_000;
  v = stubs();
  api = await testApi({ auth: realmAuthenticator(v, { now: () => clock }) });
});
afterEach(() => api.cleanup());

const as = (token: string | null, org?: string) => ({
  org: org ?? "",
  headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(org === undefined ? { "X-Org-Id": "" } : {}),
  },
});

describe("realm mode: the org's name", () => {
  it("the session names the workspace after the org, not its id", async () => {
    const r = await api.call("GET", "/v1/session", undefined, as("session", "acme"));
    expect(r.body).toMatchObject({ workspace: { id: ORG, name: "Acme Studio" } });
    expect(v.orgName).toHaveBeenCalledWith(ORG, "session");
  });

  it("is cached per org and a failure falls back to the id without failing the call", async () => {
    await api.call("GET", "/v1/session", undefined, as("session", "acme"));
    await api.call("GET", "/v1/session", undefined, as("session", "acme"));
    expect(v.orgName).toHaveBeenCalledTimes(1);
    clock += 31_000;
    v.orgName.mockRejectedValueOnce(new Error("org service down"));
    const r = await api.call("GET", "/v1/session", undefined, as("session", "acme"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ workspace: { id: ORG, name: ORG } });
  });
});

describe("realm mode: who is acting", () => {
  it("a person's session resolves the org and acts with the org role", async () => {
    const r = await api.call("GET", "/v1/session", undefined, as("session", "acme"));
    expect(r.body).toMatchObject({
      user: { id: "usr_ada", name: "Ada" },
      workspace: { id: ORG },
      principal: { actorType: "user", role: "admin", via: "jwt", scopes: ["read", "write"] },
    });
    expect(
      (await api.call("POST", "/v1/deals", { title: "x" }, as("session", "acme"))).status,
    ).toBe(201);
    expect(v.permissions).toHaveBeenCalledWith({ orgId: ORG, bearer: "session" });
  });

  it("refuses a missing or unknown token, a missing org, an org one is not in, and services", async () => {
    const desk = (token: string | null, org?: string) =>
      api.call("GET", "/v1/desk?scope=team", undefined, as(token, org));
    expect((await desk(null, "acme")).status).toBe(401);
    expect((await desk("nope", "acme")).status).toBe(401);
    expect((await desk("session")).status).toBe(400);
    expect((await desk("session", "globex")).status).toBe(403);
    expect((await desk("stranger", "acme")).status).toBe(403);
    expect((await desk("service", "acme")).status).toBe(403);
  });

  it("a realm that cannot answer is 502", async () => {
    v.authenticate.mockRejectedValueOnce(new Error("auth-service answered 502"));
    const r = await api.call("GET", "/v1/desk?scope=team", undefined, as("session", "acme"));
    expect(r).toMatchObject({ status: 502, body: { error: { code: "upstream" } } });
  });

  it("a read-only API token of a person reads but cannot write, and never shares the session's answer", async () => {
    // The session first, so a cache keyed per person would hand its answer to the token.
    await api.call("GET", "/v1/session", undefined, as("session", "acme"));
    const read = as("ada_read", "acme");
    const s = await api.call<{ principal: { via: string; scopes: string[]; actorType: string } }>(
      "GET",
      "/v1/session",
      undefined,
      read,
    );
    expect(s.body.principal).toMatchObject({
      via: "token",
      actorType: "api_key",
      scopes: ["read"],
    });
    expect((await api.call("GET", "/v1/desk?scope=team", undefined, read)).status).toBe(200);
    expect((await api.call("POST", "/v1/deals", { title: "No" }, read)).status).toBe(403);
    expect(v.permissions).toHaveBeenCalledWith({ orgId: ORG, bearer: "ada_read" });
  });

  it("an agent acts for its person, recorded as itself", async () => {
    const agent = as("agent", "acme");
    const created = await api.call<{ dealId: string }>(
      "POST",
      "/v1/deals",
      { title: "By agent" },
      agent,
    );
    expect(created.status).toBe(201);
    const events = await api.call<{ events: { actorType: string; actorId: string }[] }>(
      "GET",
      "/v1/events?since=0",
      undefined,
      agent,
    );
    expect(events.body.events[0]).toMatchObject({ actorType: "api_key", actorId: "agt_dev" });
    const s = await api.call<{ user: { id: string } }>("GET", "/v1/session", undefined, agent);
    expect(s.body.user.id).toBe("usr_ada");
  });

  it("an organization key acts as itself in its own org, with the role bound to it", async () => {
    const write = as("key_write");
    const created = await api.call("POST", "/v1/deals", { title: "By key" }, write);
    expect(created.status).toBe(201);
    const events = await api.call<{ events: { actorType: string; actorId: string }[] }>(
      "GET",
      "/v1/events?since=0",
      undefined,
      write,
    );
    expect(events.body.events[0]).toMatchObject({ actorType: "api_key", actorId: "tok_w" });
    expect(
      (await api.call("GET", "/v1/desk?scope=team", undefined, as("key_write", "acme"))).status,
    ).toBe(200);
    expect(
      (await api.call("GET", "/v1/desk?scope=team", undefined, as("key_elsewhere", "acme"))).status,
    ).toBe(403);
    expect((await api.call("GET", "/v1/desk?scope=team", undefined, as("key_none"))).status).toBe(
      403,
    );
  });

  it("an organization key cannot decide a suggestion; that is a person's step", async () => {
    const write = as("key_write");
    const s = await api.call<{ suggestionId: string }>(
      "POST",
      "/v1/suggestions",
      { type: "question", userId: "usr_ada", summary: "Is this a deal?", confidence: 0.9 },
      write,
    );
    expect(s.status).toBe(201);
    const r = await api.call(
      "POST",
      `/v1/suggestions/${s.body.suggestionId}/accept`,
      undefined,
      write,
    );
    expect(r).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
  });

  it("keeps org's answer 30 s per credential", async () => {
    const read = as("ada_read", "acme");
    await api.call("GET", "/v1/teammates", undefined, read);
    await api.call("GET", "/v1/teammates", undefined, read);
    expect(v.permissions).toHaveBeenCalledTimes(1);
    clock += KEY_CACHE_TTL_MS + 1;
    await api.call("GET", "/v1/teammates", undefined, read);
    expect(v.permissions).toHaveBeenCalledTimes(2);
  });
});

describe("realm mode: membership per user (decision 59)", () => {
  const write = () => as("key_write");
  const newDeal = async () =>
    (await api.call<{ dealId: string }>("POST", "/v1/deals", { title: "Owned" }, write())).body
      .dealId;

  it("an organization key assigns a member as owner and gets invalid for anyone else", async () => {
    const id = await newDeal();
    const ok = await api.call("POST", `/v1/deals/${id}/owner`, { ownerId: "usr_bo" }, write());
    expect(ok.status).toBe(200);
    const no = await api.call("POST", `/v1/deals/${id}/owner`, { ownerId: "usr_eve" }, write());
    expect(no).toMatchObject({
      status: 400,
      body: { error: { code: "invalid", message: "usr_eve is not a member of this workspace" } },
    });
    expect(v.member).toHaveBeenCalledWith(ORG, "usr_bo");
    expect(v.members).not.toHaveBeenCalled();
  });

  it("caches each answer 30 s, a refusal too", async () => {
    const id = await newDeal();
    for (const ownerId of ["usr_bo", "usr_bo", "usr_eve", "usr_eve"])
      await api.call("POST", `/v1/deals/${id}/owner`, { ownerId }, write());
    expect(v.member).toHaveBeenCalledTimes(2);
    clock += KEY_CACHE_TTL_MS + 1;
    await api.call("POST", `/v1/deals/${id}/owner`, { ownerId: "usr_bo" }, write());
    expect(v.member).toHaveBeenCalledTimes(3);
  });

  it("a realm that cannot say who a user is gives 502, not a refusal", async () => {
    const id = await newDeal();
    v.member.mockRejectedValueOnce(new HttpError("upstream", "The realm could not answer"));
    const r = await api.call("POST", `/v1/deals/${id}/owner`, { ownerId: "usr_bo" }, write());
    expect(r).toMatchObject({ status: 502, body: { error: { code: "upstream" } } });
  });

  it("list_teammates for a key holds only members the org's deals reference", async () => {
    const empty = await api.call<unknown[]>("GET", "/v1/teammates", undefined, write());
    expect(empty).toMatchObject({ status: 200, body: [] });
    const id = await newDeal();
    await api.call("POST", `/v1/deals/${id}/owner`, { ownerId: "usr_bo" }, write());
    const team = await api.call<{ id: string }[]>("GET", "/v1/teammates", undefined, write());
    expect(team.body).toEqual([{ id: "usr_bo", name: "Bo", role: "member" }]);
  });

  it("a person lists every member with their own token", async () => {
    const team = await api.call<{ id: string }[]>(
      "GET",
      "/v1/teammates",
      undefined,
      as("session", "acme"),
    );
    expect(team.body.map((t) => t.id)).toEqual(["usr_ada", "usr_bo"]);
    expect(v.members).toHaveBeenCalledWith(ORG, "session");
    expect(v.member).not.toHaveBeenCalled();
  });
});

describe("auth mode from the environment", () => {
  it("defaults to realm; dev only when asked, never in production, only on loopback (L3)", () => {
    expect(authModeOf({})).toBe("realm");
    expect(authModeOf({ NODE_ENV: "production" })).toBe("realm");
    expect(authModeOf({ AUTH_MODE: "dev" })).toBe("dev");
    expect(authModeOf({ AUTH_MODE: "dev", HOST: "127.0.0.1" })).toBe("dev");
    expect(() => authModeOf({ AUTH_MODE: "dev", HOST: "0.0.0.0" })).toThrow(/loopback/);
    expect(() => authModeOf({ AUTH_MODE: "dev", NODE_ENV: "production" })).toThrow(/refused/);
    expect(() => authModeOf({ AUTH_MODE: "open" })).toThrow(/dev or realm/);
    expect(authFromEnv({ AUTH_MODE: "dev" }).mode).toBe("dev");
  });

  it("service addresses: explicit first, else the service's name (RFC-0023)", () => {
    expect(serviceUrl(undefined, "org")).toBe("http://org:3000");
    expect(serviceUrl("http://10.0.0.7:3000/", "org")).toBe("http://10.0.0.7:3000");
    expect(serviceUrl("", "org")).toBe("http://org:3000");
    expect(serviceUrl("", "iam", { optional: true })).toBeUndefined();
    expect(serviceUrl(undefined, "foldbase", { port: 3001 })).toBe("http://foldbase:3001");
    const env = withServiceDefaults({
      IAM_SERVICE_URL: "",
      CUSTOMERS_SERVICE_URL: "http://c.test",
    });
    expect(env.ORG_SERVICE_URL).toBe("http://org:3000");
    expect(env.IAM_SERVICE_URL).toBeUndefined();
    expect(env.CUSTOMERS_SERVICE_URL).toBe("http://c.test");
    expect(withServiceDefaults({}).IAM_SERVICE_URL).toBe("http://iam:3000");
    expect(withServiceDefaults({}).CUSTOMERS_SERVICE_URL).toBe("http://customers:3000");
  });

  it("realm mode needs the realm's addresses and never a shared JWT secret", () => {
    expect(() => realmVerifiersFromEnv({})).toThrow(/AUTH_JWKS_URI/);
    // ORG_SERVICE_URL falls back to http://org:3000 (RFC-0023), so the issuer is next.
    expect(() => realmVerifiersFromEnv({ AUTH_JWKS_URI: "http://x/jwks" })).toThrow(/AUTH_ISSUER/);
    expect(() =>
      realmVerifiersFromEnv({
        AUTH_JWKS_URI: "http://x",
        ORG_SERVICE_URL: "http://o",
        JWT_SECRET: "s",
      }),
    ).toThrow(/JWT_SECRET/);
    // L2: without an issuer and audience the token's iss and aud would go unchecked.
    expect(() =>
      realmVerifiersFromEnv({ AUTH_JWKS_URI: "http://x", ORG_SERVICE_URL: "http://o" }),
    ).toThrow(/AUTH_ISSUER/);
    expect(() =>
      realmVerifiersFromEnv({
        AUTH_JWKS_URI: "http://x",
        ORG_SERVICE_URL: "http://o",
        AUTH_ISSUER: "https://q.test",
      }),
    ).toThrow(/AUTH_AUDIENCE/);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      authFromEnv({
        AUTH_MODE: "realm",
        AUTH_JWKS_URI: "http://x",
        ORG_SERVICE_URL: "http://o",
        AUTH_ISSUER: "https://q.test",
        AUTH_AUDIENCE: "quillpath",
      }).mode,
    ).toBe("realm");
    warn.mockRestore();
  });
});
