// Session gates, the /v1 proxy and the first-run routes in realm mode, with
// fetch stubbed: no realm runs (no realm in unit tests). Plus dev mode and
// the config's guard against dev mode in production.

import { describe, expect, it, vi } from "vitest";
import type { OrgSummary } from "../boot";
import { safeReturnTo } from "../boot";
import { serverConfig } from "./config";
import { switchOrg } from "./first-run";
import { SWITCH_PATH, accountPagePath, invitationPath, orgPagePath, switchOrgPath } from "../boot";
import { pickOrg, resolveGate } from "./gate";
import { proxy } from "./proxy";

const AUTH = "http://auth.test";
const API = "http://api.test";
const ORG = "http://org.test";
const TOKEN = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c3JfYWRhIn0.c2ln";
const realm = serverConfig({
  AUTH_MODE: "realm",
  API_URL: API,
  AUTH_SERVICE_URL: AUTH,
  ORG_SERVICE_URL: ORG,
});
const dev = serverConfig({ AUTH_MODE: "dev", API_URL: API });

const ACME: OrgSummary = { id: "org_acme", slug: "acme", name: "Acme", role: "owner" };
const BETA: OrgSummary = { id: "org_beta", slug: "beta", name: "Beta", role: "member" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A stub realm: auth-service with one valid cookie, and org-service's /api/orgs. */
function realmFetch(
  opts: { orgs?: OrgSummary[]; orgsStatus?: number; invitations?: unknown[] } = {},
) {
  const orgs = opts.orgs ?? [];
  return vi.fn(async (url: string, init?: RequestInit) => {
    const cookie = new Headers(init?.headers).get("cookie");
    const auth = new Headers(init?.headers).get("authorization");
    const signedIn = cookie === "oidc_session=good";
    if (url === `${AUTH}/api/session`)
      return signedIn
        ? json({ is_authenticated: true, subject: "s", email: "ada@x.test", name: "Ada" })
        : json({ is_authenticated: false }, 401);
    if (url === `${AUTH}/api/token`) return signedIn ? json({ token: TOKEN }) : json({}, 401);
    if (url === `${ORG}/api/orgs`) {
      if (auth !== `Bearer ${TOKEN}`) return json({ error: { code: "unauthenticated" } }, 401);
      return opts.orgsStatus ? json({}, opts.orgsStatus) : json({ orgs });
    }
    if (url === `${ORG}/api/invitations`)
      return auth === `Bearer ${TOKEN}`
        ? json({ invitations: opts.invitations ?? [] })
        : json({}, 401);
    if (url.startsWith(`${API}/v1/`))
      return json({ ok: true, auth, org: new Headers(init?.headers).get("x-org-id") });
    throw new Error(`unexpected fetch ${url}`);
  });
}

describe("server config", () => {
  it("defaults to realm; dev only when asked and never in production (L3)", () => {
    expect(serverConfig({}).mode).toBe("realm");
    expect(serverConfig({ AUTH_MODE: "dev" }).mode).toBe("dev");
    expect(() =>
      serverConfig({ NODE_ENV: "production", AUTH_MODE: "dev", QUILLPATH_ALLOW_DEV: "1" }),
    ).toThrow(/refused/);
    expect(serverConfig({}).apiUrl).toBe("http://api:3000");
    expect(serverConfig({ AUTH_MODE: "dev" }).apiUrl).toBe("http://localhost:4872");
    expect(serverConfig({ NODE_ENV: "production" }).mode).toBe("realm");
    expect(() => serverConfig({ NODE_ENV: "production", AUTH_MODE: "dev" })).toThrow(/refused/);
    expect(() => serverConfig({ AUTH_MODE: "magic" })).toThrow();
    expect(serverConfig({ API_URL: "http://a.test/" }).apiUrl).toBe("http://a.test");
  });

  it("realm addresses: explicit first, else the service's name (RFC-0023)", () => {
    const none = serverConfig({ AUTH_MODE: "realm" });
    expect(none.apiUrl).toBe("http://api:3000");
    expect(none.authServiceUrl).toBe("http://auth:3000");
    expect(none.orgServiceUrl).toBe("http://org:3000");
    expect(none.customersServiceUrl).toBe("http://customers:3000");

    const given = serverConfig({
      AUTH_MODE: "realm",
      API_SERVICE_URL: "http://10.0.0.5:3000/",
      AUTH_SERVICE_URL: "http://10.0.0.6:3000",
      ORG_SERVICE_URL: "http://10.0.0.7:3000/",
      CUSTOMERS_SERVICE_URL: "http://10.0.0.8:3000",
    });
    expect(given.apiUrl).toBe("http://10.0.0.5:3000");
    expect(given.authServiceUrl).toBe("http://10.0.0.6:3000");
    expect(given.orgServiceUrl).toBe("http://10.0.0.7:3000");
    expect(given.customersServiceUrl).toBe("http://10.0.0.8:3000");
    // API_URL wins over the platform's API_SERVICE_URL, as before.
    expect(
      serverConfig({ API_URL: "http://a.test", API_SERVICE_URL: "http://b.test" }).apiUrl,
    ).toBe("http://a.test");

    // Empty: an optional service is off; a required one takes its name.
    const empty = serverConfig({
      AUTH_MODE: "realm",
      CUSTOMERS_SERVICE_URL: "",
      ORG_SERVICE_URL: " ",
    });
    expect(empty.customersServiceUrl).toBeUndefined();
    expect(empty.orgServiceUrl).toBe("http://org:3000");
  });

  it("dev mode takes no default service addresses", () => {
    const d = serverConfig({ AUTH_MODE: "dev" });
    expect(d.authServiceUrl).toBeUndefined();
    expect(d.orgServiceUrl).toBeUndefined();
    expect(d.customersServiceUrl).toBeUndefined();
    expect(
      serverConfig({ AUTH_MODE: "dev", ORG_SERVICE_URL: "http://o.test/" }).orgServiceUrl,
    ).toBe("http://o.test");
  });

  it("returnTo is a path on this site only", () => {
    expect(safeReturnTo("/list")).toBe("/list");
    expect(safeReturnTo("//evil.test")).toBe("/app");
    expect(safeReturnTo("https://evil.test")).toBe("/app");
    expect(safeReturnTo("/\\evil.test")).toBe("/app");
    expect(safeReturnTo(undefined)).toBe("/app");
  });
});

describe("desk gate", () => {
  it("dev mode goes straight to the desk in the dev org, without asking anyone", async () => {
    const f = vi.fn();
    const gate = await resolveGate({
      config: dev,
      sessionCookie: undefined,
      orgCookie: undefined,
      fetch: f,
    });
    expect(gate).toEqual({ kind: "ready", orgId: "org_dev", orgs: null });
    expect(f).not.toHaveBeenCalled();
  });

  it("realm: no cookie or a dead session → sign in", async () => {
    const f = realmFetch({ orgs: [ACME] });
    expect(
      await resolveGate({
        config: realm,
        sessionCookie: undefined,
        orgCookie: undefined,
        fetch: f,
      }),
    ).toEqual({ kind: "signin" });
    expect(f).not.toHaveBeenCalled();
    expect(
      await resolveGate({ config: realm, sessionCookie: "stale", orgCookie: undefined, fetch: f }),
    ).toEqual({ kind: "signin" });
  });

  it("realm: signed in without an org → create one", async () => {
    const f = realmFetch({ orgs: [] });
    expect(
      await resolveGate({ config: realm, sessionCookie: "good", orgCookie: undefined, fetch: f }),
    ).toEqual({ kind: "create_org" });
  });

  it("realm: the cookie's org if the person is in it, else the first", async () => {
    const f = realmFetch({ orgs: [ACME, BETA] });
    const base = { config: realm, sessionCookie: "good", fetch: f };
    expect(await resolveGate({ ...base, orgCookie: "beta" })).toEqual({
      kind: "ready",
      orgId: "org_beta",
      orgs: [ACME, BETA],
    });
    expect(await resolveGate({ ...base, orgCookie: "org_beta" })).toMatchObject({
      orgId: "org_beta",
    });
    expect(await resolveGate({ ...base, orgCookie: "org_gone" })).toMatchObject({
      orgId: "org_acme",
    });
    expect(pickOrg([], "x")).toBeUndefined();
  });

  it("realm: the api refusing the token → sign in; the api failing → an error", async () => {
    expect(
      await resolveGate({
        config: realm,
        sessionCookie: "good",
        orgCookie: undefined,
        fetch: realmFetch({ orgsStatus: 401 }),
      }),
    ).toEqual({ kind: "signin" });
    await expect(
      resolveGate({
        config: realm,
        sessionCookie: "good",
        orgCookie: undefined,
        fetch: realmFetch({ orgsStatus: 502 }),
      }),
    ).rejects.toThrow(/502/);
  });
});

describe("invitations waiting", () => {
  it("the gate carries the person's open invitations, and none when org cannot say", async () => {
    const withOne = await resolveGate({
      config: realm,
      sessionCookie: "good",
      orgCookie: undefined,
      fetch: realmFetch({
        orgs: [ACME],
        invitations: [
          { id: "inv_1", role: "member", org_name: "Base9", invited_by_name: "Jazari Leo" },
        ],
      }),
    });
    expect(withOne).toMatchObject({
      kind: "ready",
      invitations: [{ id: "inv_1", orgName: "Base9", role: "member", invitedBy: "Jazari Leo" }],
    });
    const none = await resolveGate({
      config: realm,
      sessionCookie: "good",
      orgCookie: undefined,
      fetch: realmFetch({ orgs: [ACME] }),
    });
    expect(none).toEqual({ kind: "ready", orgId: "org_acme", orgs: [ACME] });
    expect(invitationPath("inv_1", { lang: "tr" })).toBe(
      "/org/invitations/inv_1?returnTo=%2Fapp%2Fworkspace&lang=tr",
    );
  });
});

describe("/v1 proxy", () => {
  const req = (path: string, init: RequestInit = {}) =>
    new Request(`http://web.test/api/v1/${path}`, init);

  it("dev: adds X-Dev-User and X-Org-Id from config; drops cookies and client credentials", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      json({ ok: true }),
    );
    const res = await proxy(
      req("deals?scope=team&q=a%20b", {
        headers: {
          cookie: "oidc_session=good; other=1",
          authorization: "Bearer stolen",
          "x-dev-user": "usr_dev_viewer",
          "x-org-id": "org_other",
          accept: "application/json",
        },
      }),
      ["deals"],
      { config: dev, sessionCookie: "good", fetch: f },
    );
    expect(res.status).toBe(200);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(`${API}/v1/deals?scope=team&q=a%20b`);
    const h = new Headers(init?.headers);
    expect(h.get("x-dev-user")).toBe("usr_dev");
    expect(h.get("x-org-id")).toBe("org_dev");
    expect(h.get("cookie")).toBeNull();
    expect(h.get("authorization")).toBeNull();
    expect(h.get("accept")).toBe("application/json");
  });

  it("realm: bearer from auth's /api/token, the browser's X-Org-Id, body and Idempotency-Key pass", async () => {
    const f = realmFetch();
    const res = await proxy(
      req("deals", {
        method: "POST",
        headers: {
          "x-org-id": "acme",
          "idempotency-key": "k1",
          "content-type": "application/json",
        },
        body: JSON.stringify({ title: "A" }),
      }),
      ["deals"],
      { config: realm, sessionCookie: "good", fetch: f },
    );
    expect(await res.json()).toEqual({ ok: true, auth: `Bearer ${TOKEN}`, org: "acme" });
    const apiCall = f.mock.calls.find(([u]) => u === `${API}/v1/deals`)!;
    const h = new Headers(apiCall[1]?.headers);
    expect(h.get("idempotency-key")).toBe("k1");
    expect(new TextDecoder().decode(apiCall[1]?.body as ArrayBuffer)).toBe('{"title":"A"}');
    expect(h.get("x-dev-user")).toBeNull();
  });

  it("realm: no session → 401 envelope, never calling the api", async () => {
    const f = realmFetch();
    const res = await proxy(req("desk"), ["desk"], {
      config: realm,
      sessionCookie: undefined,
      fetch: f,
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: { code: "unauthenticated", message: "Sign in again" },
    });
    expect(f.mock.calls.some(([u]) => u.startsWith(API))).toBe(false);
  });

  it("refuses /v1/auth, dot segments and odd characters; answers 502 when the api is down", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const deps = { config: dev, sessionCookie: undefined, fetch: f };
    expect((await proxy(req("auth/session"), ["auth", "session"], deps)).status).toBe(404);
    expect((await proxy(req("x"), ["deals", ".."], deps)).status).toBe(404);
    expect((await proxy(req("x"), ["deals", "a/b"], deps)).status).toBe(404);
    expect((await proxy(req("x"), [], deps)).status).toBe(404);
    expect(f).not.toHaveBeenCalled();
    const down = await proxy(req("desk"), ["desk"], deps);
    expect(down.status).toBe(502);
    expect(await down.json()).toMatchObject({ error: { code: "upstream" } });
  });

  it("does not pass Set-Cookie back", async () => {
    const f = vi.fn(
      async () =>
        new Response("{}", {
          headers: { "set-cookie": "x=1", "content-type": "application/json" },
        }),
    );
    const res = await proxy(req("desk"), ["desk"], {
      config: dev,
      sessionCookie: undefined,
      fetch: f,
    });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("content-type")).toBe("application/json");
  });
});

describe("org pages", () => {
  it("links to org-service's pages with returnTo, the org, language and theme", () => {
    expect(orgPagePath("choose", { returnTo: SWITCH_PATH })).toBe(
      "/org/choose?returnTo=%2Fapp%2Fworkspace",
    );
    expect(
      orgPagePath("members", { org: "acme", returnTo: "/list", lang: "tr", theme: "dark" }),
    ).toBe("/org/acme/members?returnTo=%2Flist&lang=tr&theme=dark");
    expect(switchOrgPath("org_acme")).toBe("/app/workspace?org=org_acme");
  });
});

describe("account pages", () => {
  it("links to iam-service's pages at /account with returnTo, language and theme", () => {
    expect(accountPagePath("profile", { returnTo: "/list" })).toBe("/account?returnTo=%2Flist");
    expect(accountPagePath("tokens", { returnTo: "/", lang: "tr", theme: "dark" })).toBe(
      "/account/tokens?returnTo=%2F&lang=tr&theme=dark",
    );
  });
});

describe("org switcher", () => {
  it("switches only to an org the person is in", async () => {
    const f = realmFetch({ orgs: [ACME, BETA] });
    const ok = await switchOrg("beta", { config: realm, sessionCookie: "good", fetch: f });
    expect(ok.headers.get("set-cookie")).toMatch(/^qp_org=org_beta;/);
    expect(ok.headers.get("location")).toBe("/app");
    const no = await switchOrg("org_evil", { config: realm, sessionCookie: "good", fetch: f });
    expect(no.headers.get("set-cookie")).toBeNull();
    const out = await switchOrg("beta", { config: realm, sessionCookie: undefined, fetch: f });
    expect(out.headers.get("location")).toBe("/auth/login?returnTo=%2Fapp");
  });
});
