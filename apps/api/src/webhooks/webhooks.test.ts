// Webhooks over REST and their delivery: admin-only routes, two orgs, the
// SSRF policy, and real deliveries to a local receiver with a signature
// checked by node:crypto, retries and the delivery log.

import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Webhook, WebhookDelivery } from "@quillpath/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testApi, type TestApi } from "../testing.ts";
import { isPrivateAddress, webhookUrlCheck } from "./address.ts";
import { deliverOnce } from "./runner.ts";
import { REFUSED, httpSender } from "./sender.ts";

let api: TestApi;
beforeEach(async () => {
  api = await testApi();
});
afterEach(() => api.cleanup());

type Created = { webhook: Webhook; secret: string; commandId: string };
const create = (body: unknown, caller = {}) =>
  api.call<Created>("POST", "/v1/webhooks", body, caller);

interface Received {
  headers: IncomingMessage["headers"];
  body: string;
}

async function receiver(statuses: number[] = []) {
  const got: Received[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      got.push({ headers: req.headers, body });
      res.statusCode = statuses[got.length - 1] ?? 200;
      res.end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    got,
    url: `http://127.0.0.1:${port}/hook`,
    port,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const verify = (secret: string, r: Received) => {
  const header = String(r.headers["quillpath-signature"]);
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header) ?? [];
  const expected = createHmac("sha256", secret).update(`${t}.${r.body}`).digest("hex");
  return { ok: v1 === expected, t: Number(t) };
};

describe("webhooks: routes", () => {
  it("an admin creates, lists, edits, pings and deletes; the secret appears once", async () => {
    const r = await create({ url: "https://hooks.example/q", events: ["deal.*"] });
    expect(r.status).toBe(201);
    expect(r.body.secret).toMatch(/^whsec_/);
    const list = await api.call<Webhook[]>("GET", "/v1/webhooks");
    expect(list.body).toEqual([r.body.webhook]);
    expect(JSON.stringify(list.body)).not.toContain(r.body.secret);
    const id = r.body.webhook.id;
    const patched = await api.call<{ webhook: Webhook }>("PATCH", `/v1/webhooks/${id}`, {
      events: ["deal.created", "suggestion.*"],
      description: "CRM",
    });
    expect(patched.body.webhook).toMatchObject({ events: ["deal.created", "suggestion.*"] });
    expect((await api.call("POST", `/v1/webhooks/${id}/ping`)).status).toBe(202);
    expect((await api.call("GET", `/v1/webhooks/${id}/deliveries?limit=5`)).body).toEqual([]);
    const feed = await api.call("GET", "/v1/events?since=0");
    expect(JSON.stringify(feed.body)).toContain("webhook.updated");
    expect(JSON.stringify(feed.body)).not.toContain(r.body.secret);
    // The feed keeps only the url's origin (M4): the path of a Slack/Zapier url is a credential.
    expect(JSON.stringify(feed.body)).toContain("https://hooks.example");
    expect(JSON.stringify(feed.body)).not.toContain("hooks.example/q");
    expect((await api.call("DELETE", `/v1/webhooks/${id}`)).status).toBe(200);
    expect((await api.call("GET", "/v1/webhooks")).body).toEqual([]);
    expect((await api.call("DELETE", `/v1/webhooks/${id}`)).status).toBe(404);
  });

  // Organization keys are refused too (webhook.manage requires a person); that is org's
  // answer for a realm key, tested in auth/realm.test.ts.
  it("refuses members, viewers and read-only sessions", async () => {
    const { body } = await create({ url: "https://hooks.example/q" });
    const callers = [{ user: "usr_dev_member" }, { user: "usr_dev_viewer" }, { scopes: "read" }];
    for (const caller of callers) {
      for (const [method, path, payload] of [
        ["GET", "/v1/webhooks", undefined],
        ["POST", "/v1/webhooks", { url: "https://x.example" }],
        ["PATCH", `/v1/webhooks/${body.webhook.id}`, { enabled: false }],
        ["DELETE", `/v1/webhooks/${body.webhook.id}`, undefined],
        ["GET", `/v1/webhooks/${body.webhook.id}/deliveries`, undefined],
        ["POST", `/v1/webhooks/${body.webhook.id}/ping`, undefined],
      ] as const) {
        const r = await api.call(method, path, payload, caller);
        expect(r.status, `${method} ${path} as ${JSON.stringify(caller)}`).toBe(403);
      }
    }
  });

  it("another org's admin cannot see or touch the webhook (404, nothing changes)", async () => {
    const a = await create({ url: "https://alpha.example/q" }, { org: "org_alpha" });
    const id = a.body.webhook.id;
    const b = { org: "org_bravo" };
    expect((await api.call("GET", "/v1/webhooks", undefined, b)).body).toEqual([]);
    for (const [method, path, payload] of [
      ["PATCH", `/v1/webhooks/${id}`, { enabled: false }],
      ["DELETE", `/v1/webhooks/${id}`, undefined],
      ["GET", `/v1/webhooks/${id}/deliveries`, undefined],
      ["POST", `/v1/webhooks/${id}/ping`, undefined],
    ] as const)
      expect((await api.call(method, path, payload, b)).status).toBe(404);
    const after = await api.call<Webhook[]>("GET", "/v1/webhooks", undefined, { org: "org_alpha" });
    expect(after.body).toEqual([a.body.webhook]);
  });

  it("refuses bad input", async () => {
    for (const body of [
      {},
      { url: "not a url" },
      { url: "ftp://x.example" },
      { url: "https://x.example", events: ["deal created"] },
      { url: "https://x.example", secret: "mine" },
    ])
      expect((await create(body)).status).toBe(400);
  });
});

describe("webhooks: SSRF policy outside dev", () => {
  const dns: Record<string, string[]> = {
    "hooks.example.com": ["93.184.216.34"],
    "rebind.example.com": ["93.184.216.34", "192.168.1.10"],
    "v6.example.com": ["fd00::1"],
  };
  const check = webhookUrlCheck({
    allowLocal: false,
    resolve: async (host) => {
      const list = dns[host];
      if (!list) throw new Error("ENOTFOUND");
      return list.map((address) => ({ address }));
    },
  });

  it("allows a public https host", async () => {
    expect(await check("https://hooks.example.com/q")).toBeNull();
  });

  it.each([
    ["http://hooks.example.com/q", "https is required"],
    ["https://127.0.0.1/q", "a private or loopback address"],
    ["https://10.1.2.3/q", "a private or loopback address"],
    ["https://169.254.169.254/latest/meta-data", "a private or loopback address"],
    ["https://[::1]/q", "a private or loopback address"],
    ["https://[::ffff:127.0.0.1]/q", "a private or loopback address"],
    ["https://localhost/q", "a private or loopback address"],
    ["https://db.internal/q", "a private or loopback address"],
    ["https://intranet/q", "a private or loopback address"],
    ["https://rebind.example.com/q", "a private or loopback address"],
    ["https://v6.example.com/q", "a private or loopback address"],
    ["https://nowhere.example.com/q", "the host does not resolve"],
    ["https://user:pass@hooks.example.com/q", "credentials in the URL are not allowed"],
  ])("refuses %s", async (url, reason) => {
    expect(await check(url)).toBe(reason);
  });

  it("the routes refuse with invalid on url, on create and on edit", async () => {
    const strict = await testApi({ webhookUrls: check });
    const refused = await strict.call("POST", "/v1/webhooks", { url: "https://127.0.0.1/q" });
    expect(refused).toMatchObject({
      status: 400,
      body: { error: { code: "invalid", issues: [{ path: "url" }] } },
    });
    const ok = await strict.call<Created>("POST", "/v1/webhooks", {
      url: "https://hooks.example.com/q",
    });
    expect(ok.status).toBe(201);
    const edit = await strict.call("PATCH", `/v1/webhooks/${ok.body.webhook.id}`, {
      url: "http://hooks.example.com/q",
    });
    expect(edit.status).toBe(400);
    strict.cleanup();
  });

  it("classifies addresses", () => {
    for (const a of ["127.0.0.1", "10.0.0.1", "172.20.1.1", "192.168.0.1", "100.64.0.1", "0.0.0.0"])
      expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ["::1", "fe80::1", "fc00::1", "::ffff:7f00:1", "::ffff:10.0.0.1", "garbage"])
      expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "::ffff:1.1.1.1"])
      expect(isPrivateAddress(a), a).toBe(false);
  });
});

describe("webhooks: the sender", () => {
  it("outside dev refuses http, loopback literals and names that resolve inward", async () => {
    const strict = httpSender({ allowLocal: false, timeoutMs: 2000 });
    const rx = await receiver();
    const req = { headers: {}, body: "{}" };
    await expect(strict.send({ ...req, url: rx.url })).rejects.toThrow(/https is required/);
    await expect(strict.send({ ...req, url: `https://127.0.0.1:${rx.port}/` })).rejects.toThrow(
      REFUSED,
    );
    // localhost resolves to a loopback address: refused by the lookup, before connecting.
    await expect(strict.send({ ...req, url: `https://localhost:${rx.port}/` })).rejects.toThrow(
      REFUSED,
    );
    expect(rx.got).toHaveLength(0);
    await rx.close();
  });

  it("does not follow redirects", async () => {
    const server = createServer((_req, res) => {
      res.statusCode = 302;
      res.setHeader("Location", "http://169.254.169.254/");
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const r = await httpSender({ allowLocal: true }).send({
      url: `http://127.0.0.1:${port}/`,
      headers: {},
      body: "{}",
    });
    expect(r.status).toBe(302);
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("gives up at the deadline even when the receiver keeps trickling bytes (M3)", async () => {
    const timers: ReturnType<typeof setInterval>[] = [];
    const server = createServer((_req, res) => {
      res.writeHead(200);
      timers.push(setInterval(() => res.write("."), 50));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const started = Date.now();
    await expect(
      httpSender({ allowLocal: true, timeoutMs: 300 }).send({
        url: `http://127.0.0.1:${port}/`,
        headers: {},
        body: "{}",
      }),
    ).rejects.toThrow(/timeout after 300 ms/);
    expect(Date.now() - started).toBeLessThan(2000);
    timers.forEach(clearInterval);
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });
});

describe("webhooks: delivery to a local receiver", () => {
  it("delivers a signed event as GET /v1/events returns it, and logs the delivery", async () => {
    const rx = await receiver();
    const hook = await create({ url: rx.url, events: ["deal.created"] });
    const deal = await api.call<{ dealId: string }>("POST", "/v1/deals", { title: "Hooked" });
    await deliverOnce({ db: api.db.db, send: httpSender({ allowLocal: true }) });
    expect(rx.got).toHaveLength(1);
    const got = rx.got[0]!;
    const sig = verify(hook.body.secret, got);
    expect(sig.ok).toBe(true);
    expect(Math.abs(sig.t - Date.now() / 1000)).toBeLessThan(60);
    expect(got.headers["quillpath-timestamp"]).toBe(String(sig.t));
    expect(got.headers["quillpath-event"]).toBe("deal.created");
    const feed = await api.call<{ events: { id: string; entityId: string; action: string }[] }>(
      "GET",
      "/v1/events?since=0",
    );
    const event = feed.body.events.find(
      (e) => e.action === "deal.created" && e.entityId === deal.body.dealId,
    );
    expect(JSON.parse(got.body)).toEqual({
      type: "event",
      webhookId: hook.body.webhook.id,
      orgId: "org_dev",
      event,
    });
    // A tampered body does not verify.
    expect(
      verify(hook.body.secret, { ...got, body: got.body.replace("Hooked", "Hacked") }).ok,
    ).toBe(false);
    const log = await api.call<WebhookDelivery[]>(
      "GET",
      `/v1/webhooks/${hook.body.webhook.id}/deliveries`,
    );
    expect(log.body).toEqual([
      expect.objectContaining({ status: "ok", httpStatus: 200, attempt: 1 }),
    ]);
    await rx.close();
  });

  it("retries a failed delivery after its backoff with the same delivery id", async () => {
    const rx = await receiver([500, 200]);
    const hook = await create({ url: rx.url, events: ["deal.created"] });
    await api.call("POST", "/v1/deals", { title: "Flaky" });
    const send = httpSender({ allowLocal: true });
    await deliverOnce({ db: api.db.db, send });
    await deliverOnce({ db: api.db.db, send });
    expect(rx.got).toHaveLength(1);
    await deliverOnce({ db: api.db.db, send, now: () => new Date(Date.now() + 31_000) });
    expect(rx.got).toHaveLength(2);
    expect(rx.got[1]!.headers["quillpath-delivery"]).toBe(rx.got[0]!.headers["quillpath-delivery"]);
    expect(verify(hook.body.secret, rx.got[1]!).ok).toBe(true);
    const log = await api.call<WebhookDelivery[]>(
      "GET",
      `/v1/webhooks/${hook.body.webhook.id}/deliveries`,
    );
    expect(log.body.map((d) => [d.attempt, d.status, d.httpStatus])).toEqual([
      [2, "ok", 200],
      [1, "failed", 500],
    ]);
    await rx.close();
  });
});
