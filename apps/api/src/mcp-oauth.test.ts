// MCP sign-in through OAuth (decision 85), in process: the SDK's client against /v1/mcp with
// an ES256 token made here for the MCP resource, and a fake auth-service for the exchange.
// The real flow (registration, consent, auth 2.6.3) is checked against the local realm.

import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { devAuthenticator } from "./auth/dev.ts";
import { wantsOAuth } from "./mcp-oauth.ts";
import type { Authenticator } from "./principal.ts";
import { testApi, type TestApi } from "./testing.ts";

const RESOURCE = "http://localhost/v1/mcp";
const ISSUER = "http://localhost";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "ES256", use: "sig" };

function jwt(claims: Record<string, unknown>, key: KeyObject = privateKey): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = enc({ alg: "ES256", kid: "k1", typ: "JWT" });
  const body = enc(claims);
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${sig.toString("base64url")}`;
}

const now = () => Math.floor(Date.now() / 1000);
// What auth's exchange answers: a realm token for the connection's default agent. Since
// @baseworks/mcp 0.2.1 the tool context reads the principal and access from it (only parsed
// there; the api's own authenticator below checks it).
const REALM_TOKEN = jwt({
  iss: ISSUER,
  aud: "quillpath",
  sub: "agt_claude",
  kind: "agent",
  actor: "agent:claude-code@ada",
  act: { sub: "grant_1" },
  org_id: "org_dev",
  access: ["read", "write"],
  iat: now(),
  exp: now() + 300,
});
const oauthToken = (over: Record<string, unknown> = {}) =>
  jwt({
    iss: ISSUER,
    aud: RESOURCE,
    sub: "agt_claude",
    type: "assistant",
    actor: "agent:claude-code@ada",
    kind: "agent",
    via: "oauth",
    on_behalf_of: "user:usr_ada",
    org_id: "org_dev",
    access: ["read", "write"],
    credential_id: "grant_1",
    client_id: "https://claude.ai/oauth/claude-code-client-metadata",
    iat: now(),
    exp: now() + 300,
    ...over,
  });

// The api's own authentication in tests is dev mode, which takes no bearer: here the realm
// token the exchange returns stands for the dev identity, and anything else is refused.
const auth: Authenticator = (() => {
  const dev = devAuthenticator();
  return async (c) => {
    if (c.req.header("Authorization") !== `Bearer ${REALM_TOKEN}`)
      return { ok: false, status: 401, code: "unauthenticated", message: "not the realm token" };
    const req = { header: (n: string) => (n === "Authorization" ? undefined : c.req.header(n)) };
    return dev({ ...c, req } as never);
  };
})();

let api: TestApi;
let exchanges: string[];
const clients: Client[] = [];

beforeEach(async () => {
  exchanges = [];
  api = await testApi({
    auth,
    mcpOAuth: {
      resource: RESOURCE,
      issuer: ISSUER,
      authUrl: "http://auth.test/api",
      serviceToken: async () => "quillpath-api-service-token",
      directory: false,
      jwks: { keys: [jwk] },
      fetch: async (url, init) => {
        const body = new URLSearchParams(String(init?.body));
        exchanges.push(`${String(url)} ${body.get("grant_type")} ${body.get("resource")}`);
        return Response.json({ access_token: REALM_TOKEN, expires_in: 300 });
      },
    },
  });
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  api.cleanup();
});

async function connect(token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: (url, init) => Promise.resolve(api.app.request(url.toString(), init)),
  });
  const client = new Client({ name: "oauth-test", version: "0.0.0" });
  await client.connect(transport);
  clients.push(client);
  return client;
}

const json = (r: unknown) =>
  JSON.parse((r as { content: Array<{ text: string }> }).content[0]!.text) as Record<
    string,
    unknown
  >;

describe("wantsOAuth", () => {
  it("sends no bearer and OAuth tokens to @baseworks/mcp, keys and other tokens to mcp.ts", () => {
    expect(wantsOAuth(undefined)).toBe(true);
    expect(wantsOAuth("Bearer ")).toBe(true);
    expect(wantsOAuth(`Bearer ${oauthToken()}`)).toBe(true);
    expect(wantsOAuth("Bearer bwt_abc")).toBe(false);
    expect(wantsOAuth(`Bearer ${jwt({ kind: "human", via: "session" })}`)).toBe(false);
    expect(wantsOAuth("Bearer not.a.jwt")).toBe(false);
  });
});

describe("MCP at /v1/mcp with OAuth", () => {
  it("answers 401 with the challenge, and the metadata at the host root", async () => {
    const res = await api.app.request("/v1/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="http://localhost/.well-known/oauth-protected-resource/v1/mcp"',
    );
    const meta = await api.app.request("/.well-known/oauth-protected-resource/v1/mcp");
    expect(await meta.json()).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      scopes_supported: ["read", "write"],
    });
  });

  it("runs the same operations as the agent, after one exchange at auth", async () => {
    const client = await connect(oauthToken());
    expect(client.getServerVersion()).toMatchObject({ name: "quillpath" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "quillpath_whoami",
        "quillpath_create_deal",
        "quillpath_upsert_companies",
      ]),
    );
    const created = json(
      await client.callTool({
        name: "quillpath_create_deal",
        arguments: { title: "Through OAuth", idempotencyKey: "oauth-1" },
      }),
    );
    expect(created["dealId"]).toMatch(/^deal_/);
    const who = json(await client.callTool({ name: "quillpath_whoami", arguments: {} }));
    expect(who["principal"]).toMatchObject({ actorType: "mcp" });
    expect(exchanges).toEqual([
      `http://auth.test/api/token urn:ietf:params:oauth:grant-type:token-exchange ${RESOURCE}`,
    ]);
  });

  it("lists only reads for a read grant and refuses a write before running it", async () => {
    const client = await connect(oauthToken({ access: ["read"] }));
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("quillpath_get_desk");
    expect(names).not.toContain("quillpath_create_deal");
    const res = await api.app.request("/v1/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${oauthToken({ access: ["read"] })}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "quillpath_create_deal", arguments: { title: "No" } },
      }),
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("WWW-Authenticate")).toContain("insufficient_scope");
  });

  it("refuses a token made for another resource or signed by another key", async () => {
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const claims = JSON.parse(
      Buffer.from(oauthToken().split(".")[1]!, "base64url").toString(),
    ) as Record<string, unknown>;
    const refused = [
      oauthToken({ aud: "http://elsewhere/mcp" }),
      jwt(claims, other),
      oauthToken({ via: "token" }),
    ];
    for (const token of refused) {
      const res = await api.app.request("/v1/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(res.status).toBe(401);
    }
    expect(exchanges).toEqual([]);
  });

  it("keeps @baseworks/mcp's request limits, and a full deal batch fits in them", async () => {
    const client = await connect(oauthToken());
    const deals = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        title: `Deal ${i}`,
        external: { system: "hubspot", id: `d${i}` },
      }));
    const upsert = (n: number) =>
      client.callTool({
        name: "quillpath_upsert_deals",
        arguments: { items: deals(n) },
      });
    const full = await upsert(100);
    expect(full.isError ?? false).toBe(false);
    const over = await upsert(1001);
    expect(over.isError).toBe(true);
    expect(JSON.stringify(over.content)).toContain("at most 1000");

    const post = (body: unknown) =>
      api.app.request("/v1/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${oauthToken()}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
      });
    const ping = (id: number) => ({ jsonrpc: "2.0", id, method: "ping" });
    expect((await post({ ...ping(1), params: { pad: "x".repeat(300_000) } })).status).toBe(413);
    expect((await post(Array.from({ length: 21 }, (_, i) => ping(i)))).status).toBe(413);
  });
});
