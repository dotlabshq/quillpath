// The live adapter against a real apps/api app in dev mode: createApp over a
// migrated temporary database, called in process through `app.request`. No
// network. Every adapter method, cursor paging, idempotency keys and the error
// envelope mapping; one case goes through the web's /v1 proxy as well.

import { createApp, devAuthenticator } from "@quillpath/api";
import type { DealSummary } from "@quillpath/core";
import { openTempDatabase, type TempDatabase } from "@quillpath/db/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serverConfig } from "../server/config";
import { proxy } from "../server/proxy";
import { AdapterError, type DataAdapter } from "./adapter";
import { createLiveAdapter, toAdapterError } from "./live";

const ORIGIN = "http://api.test";
const ORG = "org_web_test";

let tmp: TempDatabase;
let app: ReturnType<typeof createApp>;
/** Requests the adapter sent, for header checks. */
let sent: { url: string; init: RequestInit }[];
/** The api's answers as text, in order: to check where a key's secret appears. */
let answers: string[];

beforeEach(async () => {
  tmp = await openTempDatabase();
  app = createApp({ db: tmp.db, auth: devAuthenticator() });
  sent = [];
  answers = [];
});
afterEach(() => tmp.cleanup());

/** An adapter whose fetch is the in-process api; `as` sets the dev user, as the proxy would. */
function adapter(opts: { as?: string; newKey?: () => string; org?: string } = {}): DataAdapter {
  return createLiveAdapter({
    orgId: opts.org ?? ORG,
    baseUrl: ORIGIN,
    ...(opts.newKey ? { newKey: opts.newKey } : {}),
    fetch: async (url, init) => {
      sent.push({ url, init });
      const headers = new Headers(init.headers);
      if (opts.as) headers.set("X-Dev-User", opts.as);
      const res = await app.request(url, { ...init, headers });
      answers.push(await res.clone().text());
      return res;
    },
  });
}

const header = (i: number, name: string) => new Headers(sent[i]?.init.headers).get(name);

/** Raises a suggestion for the dev owner, as an agent would over REST. */
async function raise(body: Record<string, unknown>): Promise<string> {
  const res = await app.request(`${ORIGIN}/v1/suggestions`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-Org-Id": ORG },
    body: JSON.stringify({ confidence: 0.9, userId: "usr_dev", ...body }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { suggestionId: string }).suggestionId;
}

describe("live adapter: reads", () => {
  it("session and teammates", async () => {
    const a = adapter();
    const s = await a.session();
    expect(s.user.id).toBe("usr_dev");
    expect(s.workspace).toMatchObject({ id: ORG, role: "admin", memberCount: 3 });
    expect(s.workspaces.map((w) => w.id)).toEqual([ORG]);
    expect((await a.listTeammates()).map((t) => t.id)).toEqual([
      "usr_dev",
      "usr_dev_member",
      "usr_dev_viewer",
    ]);
    expect(header(0, "X-Org-Id")).toBe(ORG);
    expect(header(0, "Idempotency-Key")).toBeNull();
  });

  it("desk piles, list with cursor paging and filters, deal detail, search", async () => {
    const a = adapter();
    for (const title of ["Alpha", "Bravo", "Charlie", "Delta", "Echo"])
      await a.createDeal({ title, companyName: `${title} Ltd`, contactName: `${title} Person` });

    const desk = await a.getDesk("mine");
    expect(desk.piles.mine.map((d) => d.title).sort()).toEqual([
      "Alpha",
      "Bravo",
      "Charlie",
      "Delta",
      "Echo",
    ]);
    expect(sent.at(-1)?.url).toBe(`${ORIGIN}/v1/desk?scope=mine`);

    const seen: DealSummary[] = [];
    let page = await a.listDeals({ scope: "team", sort: "title", dir: "asc", limit: 2 });
    seen.push(...page.items);
    while (page.nextCursor) {
      page = await a.listDeals({
        scope: "team",
        sort: "title",
        dir: "asc",
        limit: 2,
        cursor: page.nextCursor,
      });
      seen.push(...page.items);
    }
    expect(seen.map((d) => d.title)).toEqual(["Alpha", "Bravo", "Charlie", "Delta", "Echo"]);
    expect(page.offset).toBe(4);
    expect(page.prevCursor).toBeTruthy();
    const back = await a.listDeals({
      scope: "team",
      sort: "title",
      dir: "asc",
      limit: 2,
      cursor: page.prevCursor!,
    });
    expect(back.items.map((d) => d.title)).toEqual(["Charlie", "Delta"]);

    const filtered = await a.listDeals({ scope: "team", q: "charlie", stage: "new" });
    expect(filtered.items.map((d) => d.title)).toEqual(["Charlie"]);
    expect(filtered.total).toBe(1);
    expect(filtered.stageCounts.all).toBe(5);

    const detail = await a.getDeal(seen[0]!.id);
    expect(detail).toMatchObject({ title: "Alpha", company: { name: "Alpha Ltd" } });
    expect(detail.timeline.length).toBeGreaterThan(0);
    expect(detail.fieldMeta.find((m) => m.field === "title")).toMatchObject({ locked: true });

    expect((await a.search("bravo")).map((h) => h.label)).toContain("Bravo");
    // An empty query still sends q= (the palette lists everything).
    expect((await a.search("")).length).toBeGreaterThan(0);
    expect(sent.at(-1)?.url).toBe(`${ORIGIN}/v1/search?q=`);
  });
});

describe("live adapter: writes", () => {
  it("create, edit with locks, move, assign, note, contact; each with a key and a commandId", async () => {
    const keys: string[] = [];
    let n = 0;
    const a = adapter({ newKey: () => `k${++n}` });
    const created = await a.createDeal({ title: "Website" });
    expect(created.commandId).toMatch(/^cmd_/);
    const id = created.dealId!;

    const edited = await a.updateDeal(id, {
      stage: "proposal",
      nextStep: "Send the quote",
      value: { minor: 120000, currency: "EUR" },
      company: { name: "Acme" },
      person: { name: "Mira", email: "mira@acme.example" },
    });
    expect(edited.commandId).toMatch(/^cmd_/);
    await a.moveBall(id, "theirs");
    await a.assignOwner(id, "usr_dev_member");
    await a.addNote(id, "Called, waiting for the budget");
    await a.logContact(id);

    for (const s of sent)
      if (s.init.method !== "GET") keys.push(header(sent.indexOf(s), "Idempotency-Key")!);
    expect(keys).toEqual(["k1", "k2", "k3", "k4", "k5", "k6"]);

    const d = await a.getDeal(id);
    expect(d).toMatchObject({
      stage: "proposal",
      ball: "theirs",
      ownerId: "usr_dev_member",
      nextStep: "Send the quote",
      value: { minor: 120000, currency: "EUR" },
      company: { name: "Acme" },
      person: { name: "Mira" },
    });
    expect(d.lastContactAt).toBeTruthy();
    expect(d.fieldMeta.find((m) => m.field === "stage")).toMatchObject({
      source: "user",
      locked: true,
    });
    expect(JSON.stringify(d.timeline)).toContain("Called, waiting for the budget");
  });

  it("a replayed Idempotency-Key returns the first result and writes once", async () => {
    const a = adapter({ newKey: () => "same-key" });
    const first = await a.createDeal({ title: "Once" });
    const again = await a.createDeal({ title: "Once" });
    expect(again).toEqual(first);
    expect((await a.listDeals({ scope: "team" })).total).toBe(1);
  });

  it("undo reverts the command from the toast", async () => {
    const a = adapter();
    const { dealId } = await a.createDeal({ title: "Undo me" });
    const moved = await a.moveBall(dealId!, "done");
    expect((await a.getDeal(dealId!)).ball).toBe("done");
    const undone = await a.undo(moved.commandId);
    expect(undone.commandId).not.toBe(moved.commandId);
    expect((await a.getDeal(dealId!)).ball).toBe("mine");
  });

  it("suggestions: list, accept with an edited draft, later, reject", async () => {
    const a = adapter();
    const { dealId } = await a.createDeal({ title: "Harbor" });
    await a.moveBall(dealId!, "mine");
    const follow = await raise({
      type: "follow_up",
      dealId,
      summary: "No reply in 6 days",
      draft: "Hi, any news?",
      evidence: [{ label: "Last mail 6 days ago" }],
    });
    const stale = await raise({ type: "stale_proposal", dealId, summary: "Proposal is old" });
    const question = await raise({ type: "question", summary: "Is Mira the decision maker?" });

    const list = await a.listSuggestions();
    expect(list.map((s) => s.id).sort()).toEqual([follow, stale, question].sort());
    expect(list.find((s) => s.id === follow)).toMatchObject({
      dealTitle: "Harbor",
      payload: { draft: "Hi, any news?" },
    });

    const accepted = await a.actOnSuggestion(follow, "accept", { draft: "Hi Mira, any news?" });
    expect(accepted.commandId).toMatch(/^cmd_/);
    expect(JSON.parse(String(sent.at(-1)?.init.body))).toEqual({ draft: "Hi Mira, any news?" });
    expect((await a.getDeal(dealId!)).ball).toBe("theirs");
    await a.actOnSuggestion(stale, "later");
    await a.actOnSuggestion(question, "reject");
    expect(await a.listSuggestions()).toEqual([]);
  });

  it("the change feed: head, then only what is new", async () => {
    const a = adapter();
    const start = await a.changesSince(0, 1);
    expect(start).toMatchObject({ events: [], next: 0, head: 0 });
    const { commandId } = await a.createDeal({ title: "Fed" });
    const page = await a.changesSince(start.head);
    expect(page.events.length).toBeGreaterThan(0);
    expect(page.events.every((e) => e.commandId === commandId)).toBe(true);
    expect(page.next).toBe(page.head);
    expect((await a.changesSince(page.next)).events).toEqual([]);
  });
});

describe("live adapter: errors", () => {
  it("maps the envelope to the adapter's codes", async () => {
    const a = adapter();
    const reject = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: unknown) => e as AdapterError,
      );

    const missing = await reject(a.getDeal("deal_nope"));
    expect(missing).toBeInstanceOf(AdapterError);
    expect(missing?.code).toBe("not_found");

    const invalid = await reject(a.createDeal({ title: "x".repeat(201) }));
    expect(invalid?.code).toBe("invalid");
    expect(invalid?.message).toContain("title");

    const { commandId } = await a.createDeal({ title: "Twice" });
    const deal = (await a.listDeals({ scope: "team" })).items[0]!;
    const moved = await a.moveBall(deal.id, "done");
    await a.undo(moved.commandId);
    expect((await reject(a.undo(moved.commandId)))?.code).toBe("conflict");
    expect(commandId).toBeTruthy();

    const viewer = adapter({ as: "usr_dev_viewer" });
    expect((await reject(viewer.createDeal({ title: "No" })))?.code).toBe("forbidden");
    expect((await viewer.listDeals({ scope: "team" })).total).toBe(1);

    const stranger = adapter({ as: "usr_mallory" });
    expect((await reject(stranger.session()))?.code).toBe("unauthenticated");

    const badOrg = adapter({ org: "not an org!" });
    expect((await reject(badOrg.getDesk("team")))?.code).toBe("invalid");
  });

  it("network failures, server errors and non-JSON are unavailable", async () => {
    const down = createLiveAdapter({
      orgId: ORG,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(down.getDesk("team")).rejects.toMatchObject({ code: "unavailable" });

    const html = createLiveAdapter({
      orgId: ORG,
      fetch: async () => new Response("<html>oops</html>", { status: 200 }),
    });
    await expect(html.listTeammates()).rejects.toMatchObject({ code: "unavailable" });

    expect(
      toAdapterError(500, { error: { code: "internal", message: "Internal error" } }).code,
    ).toBe("unavailable");
    expect(toAdapterError(502, { error: { code: "upstream", message: "x" } }).code).toBe(
      "unavailable",
    );
    expect(toAdapterError(400, { error: { code: "org_required", message: "x" } }).code).toBe(
      "org_required",
    );
    expect(toAdapterError(405, { error: { code: "method_not_allowed", message: "x" } }).code).toBe(
      "invalid",
    );
    expect(toAdapterError(401, undefined).code).toBe("unauthenticated");
    expect(toAdapterError(404, "nope").code).toBe("not_found");
    expect(toAdapterError(503, null)).toMatchObject({ code: "unavailable", message: "HTTP 503" });
  });
});

describe("live adapter: webhooks", () => {
  it("create (secret once), list, edit, off and on, ping, deliveries, delete", async () => {
    const a = adapter();
    expect(await a.listWebhooks()).toEqual([]);
    const created = await a.createWebhook({
      url: "https://hooks.example/q",
      events: ["deal.*"],
      description: "CRM",
    });
    expect(created.secret).toMatch(/^whsec_/);
    expect(created.commandId).toBeTruthy();
    expect(created.webhook).toMatchObject({
      url: "https://hooks.example/q",
      events: ["deal.*"],
      description: "CRM",
      status: "active",
      failureCount: 0,
    });
    const id = created.webhook.id;
    expect(await a.listWebhooks()).toEqual([created.webhook]);

    const edited = await a.updateWebhook(id, { events: [], description: null });
    expect(edited.commandId).toBeTruthy();
    expect(edited.webhook.events).toEqual([]);
    expect(edited.webhook.description).toBeUndefined();
    expect(sent.at(-1)?.init.method).toBe("PATCH");

    const off = await a.updateWebhook(id, { enabled: false });
    expect(off.webhook).toMatchObject({ status: "disabled", disabledReason: "manual" });
    await expect(a.pingWebhook(id)).rejects.toMatchObject({ code: "invalid" });
    expect((await a.updateWebhook(id, { enabled: true })).webhook.status).toBe("active");

    const ping = await a.pingWebhook(id);
    expect(ping).toMatchObject({ queued: true });
    expect(ping.jobId).toBeTruthy();
    expect(await a.listWebhookDeliveries(id, 5)).toEqual([]);
    expect(sent.at(-1)?.url).toBe(`${ORIGIN}/v1/webhooks/${id}/deliveries?limit=5`);

    // Webhook changes cannot be undone.
    await expect(a.undo(edited.commandId)).rejects.toMatchObject({ code: "conflict" });

    const feed = await a.changesSince(0);
    expect(feed.events.map((e) => e.action)).toContain("webhook.created");
    expect(answers.filter((body) => body.includes(created.secret))).toHaveLength(1);

    await a.deleteWebhook(id);
    expect(sent.at(-1)?.init.method).toBe("DELETE");
    expect(await a.listWebhooks()).toEqual([]);
    await expect(a.deleteWebhook(id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses members and viewers with forbidden", async () => {
    const { webhook } = await adapter().createWebhook({ url: "https://hooks.example/q" });
    for (const as of ["usr_dev_member", "usr_dev_viewer"]) {
      const a = adapter({ as });
      for (const p of [
        a.listWebhooks(),
        a.createWebhook({ url: "https://hooks.example/x" }),
        a.updateWebhook(webhook.id, { enabled: false }),
        a.deleteWebhook(webhook.id),
        a.listWebhookDeliveries(webhook.id),
        a.pingWebhook(webhook.id),
      ])
        await expect(p).rejects.toMatchObject({ code: "forbidden" });
    }
  });

  it("a refused URL is invalid with an issue on url, on create and on edit", async () => {
    // A stand-in for the api's SSRF policy (webhooks/address.ts) outside dev mode.
    const strict = createApp({
      db: tmp.db,
      auth: devAuthenticator(),
      webhookUrls: async (url) =>
        url.startsWith("https://127.") ? "a private or loopback address" : null,
    });
    const a = createLiveAdapter({
      orgId: ORG,
      baseUrl: ORIGIN,
      fetch: async (url, init) => strict.request(url, init),
    });
    const refused = await a.createWebhook({ url: "https://127.0.0.1/q" }).then(
      () => null,
      (e: unknown) => e as AdapterError,
    );
    expect(refused).toBeInstanceOf(AdapterError);
    expect(refused?.code).toBe("invalid");
    expect(refused?.issues).toEqual([{ path: "url", message: "a private or loopback address" }]);

    const { webhook } = await a.createWebhook({ url: "https://hooks.example/q" });
    await expect(a.updateWebhook(webhook.id, { url: "https://127.0.0.2/" })).rejects.toMatchObject({
      code: "invalid",
      issues: [{ path: "url" }],
    });
    await expect(a.createWebhook({ url: "ftp://x" })).rejects.toMatchObject({
      code: "invalid",
      issues: [{ path: "url" }],
    });
  });
});

describe("live adapter through the web's /v1 proxy (dev mode)", () => {
  it("the proxy adds the dev identity from server config; the browser sends none", async () => {
    const config = serverConfig({
      AUTH_MODE: "dev",
      API_URL: ORIGIN,
      QUILLPATH_DEV_USER: "usr_dev_member",
      QUILLPATH_DEV_ORG: ORG,
    });
    const seenByApi: Headers[] = [];
    const browser = createLiveAdapter({
      orgId: "org_whatever_the_browser_says",
      baseUrl: "http://web.test/api",
      fetch: async (url, init) => {
        const path = new URL(url).pathname.replace(/^\/api\/v1\//, "").split("/");
        return proxy(new Request(url, init), path, {
          config,
          sessionCookie: undefined,
          fetch: async (target, apiInit) => {
            seenByApi.push(new Headers(apiInit?.headers));
            return app.request(target, apiInit);
          },
        });
      },
    });
    const { dealId } = await browser.createDeal({ title: "Through the proxy" });
    const d = await browser.getDeal(dealId!);
    expect(d.ownerId).toBe("usr_dev_member");
    expect(seenByApi[0]?.get("X-Org-Id")).toBe(ORG);
    expect(seenByApi[0]?.get("X-Dev-User")).toBe("usr_dev_member");
    expect(seenByApi[0]?.get("Idempotency-Key")).toBeTruthy();
    expect((await browser.session()).workspace.id).toBe(ORG);
  });
});
