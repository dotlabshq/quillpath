// org-service's admission call: the service token, the body, and an extension's answer.

import { defineExtension } from "@baseworks/extensions";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseAdmission, type AdmissionVerifier } from "./admission.ts";
import type { ExtensionServices } from "./extensions.ts";
import { testApi, type TestApi } from "./testing.ts";

let api: TestApi | undefined;
afterEach(() => api?.cleanup());

const ISSUER = "https://quillpath.test";
let verifier: AdmissionVerifier;
let sign: (claims: { sub?: string; aud?: string; iss?: string }) => Promise<string>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256" };
  verifier = {
    keys: createLocalJWKSet({ keys: [jwk] }),
    issuer: ISSUER,
    audience: "quillpath-api",
    callers: ["org-service"],
  };
  sign = (c) =>
    new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: "k1" })
      .setSubject(c.sub ?? "org-service")
      .setAudience(c.aud ?? "quillpath-api")
      .setIssuer(c.iss ?? ISSUER)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
});

const invite = {
  action: "invite",
  org_id: "org_a",
  role: "member",
  from_role: null,
  actor: { user_id: "u1", actor: "user:u1" },
  owner: { user_id: "u1", org_ids: ["org_a"] },
  usage: { members: { owner: 1, admin: 0, member: 0, viewer: 0 }, invitations: {} },
};

const ask = async (body: unknown, token?: string) => {
  const res = await api!.app.request("/_/admission", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token !== undefined ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};

const seen: unknown[] = [];
const seats = defineExtension<ExtensionServices>({
  name: "seats",
  version: "0.0.1",
  description: "A test seat cap",
  api_version: 1,
  setup(host) {
    host.before("invite", (ctx) => {
      const a = ctx.services.admission();
      seen.push(a);
      const people = (a?.usage?.members.owner ?? 0) + (a?.usage?.members.member ?? 0);
      if (people >= 1) {
        ctx.services.detail({
          key: "people",
          count: people,
          max: 1,
          plan: "free",
          billing_url: "/b",
        });
        throw host.refuse("limit_reached", "Your plan allows 1 person.", { status: 402 });
      }
    });
  },
});

describe("admission", () => {
  it("parses org-service's body and refuses anything else", () => {
    expect(parseAdmission(invite)?.usage?.members.owner).toBe(1);
    expect(parseAdmission(invite)?.usage?.invitations.viewer).toBe(0);
    expect(parseAdmission({ ...invite, action: "delete" })).toBeNull();
    expect(parseAdmission({ ...invite, role: "god" })).toBeNull();
    expect(parseAdmission({ ...invite, org_id: null })).toBeNull();
    expect(
      parseAdmission({ ...invite, action: "create_org", org_id: null, usage: null }),
    ).not.toBeNull();
  });

  it("without a verifier the route is not there (org-service then goes on)", async () => {
    api = await testApi();
    expect((await ask(invite, "x")).status).toBe(404);
  });

  it("checks the service token: audience, issuer, caller", async () => {
    api = await testApi({ admission: verifier });
    expect((await ask(invite)).status).toBe(401);
    expect((await ask(invite, await sign({ aud: "foldbase" }))).status).toBe(401);
    expect((await ask(invite, await sign({ iss: "https://elsewhere.test" }))).status).toBe(401);
    expect((await ask(invite, await sign({ sub: "iam-service" }))).status).toBe(403);
    expect((await ask({ action: "invite" }, await sign({}))).status).toBe(400);
  });

  it("with no extension everything is admitted (self-hosting has no limits)", async () => {
    api = await testApi({ admission: verifier });
    expect((await ask(invite, await sign({}))).status).toBe(204);
  });

  it("an extension's refusal is the flat 402 org-service reads, with its details", async () => {
    api = await testApi({ admission: verifier, extensions: [seats] });
    const r = await ask(invite, await sign({}));
    expect(r.status).toBe(402);
    expect(r.body).toEqual({
      error: "limit_reached",
      message: "Your plan allows 1 person.",
      key: "people",
      count: 1,
      max: 1,
      plan: "free",
      billing_url: "/b",
    });
    expect(seen.at(-1)).toMatchObject({ action: "invite", org_id: "org_a", role: "member" });
    const empty = { ...invite, usage: { members: {}, invitations: {} } };
    expect((await ask(empty, await sign({}))).status).toBe(204);
  });

  it("is outside /v1: no person's sign-in reaches it", async () => {
    api = await testApi({ admission: verifier, extensions: [seats] });
    const r = await api.call("POST", "/v1/_/admission", invite);
    expect(r.status).toBe(404);
  });
});
