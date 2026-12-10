// The four extension points with a small extension, over REST and MCP, and the no-op without one.

import { defineExtension } from "@baseworks/extensions";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionServices } from "./extensions.ts";
import { testApi, type TestApi } from "./testing.ts";

let api: TestApi | undefined;
afterEach(() => api?.cleanup());

const seen: string[] = [];
const capped = defineExtension<ExtensionServices>({
  name: "capped",
  version: "0.0.1",
  description: "A test cap",
  api_version: 1,
  setup(host) {
    host.before("create_deal", async (ctx) => {
      if ((await ctx.services.openDealCount()) >= 2)
        throw host.refuse("limit_reached", "Two open deals here", { status: 402 });
    });
    host.on("deal.created", (event) => {
      seen.push(event.type);
    });
    host.menu({ id: "hello", label: "Hello", href: "/v1/x/capped/hello", placement: "settings" });
    // A status badge for the app's top bar (placement `status`).
    host.menu({ id: "plan", label: "Plan", href: "/v1/x/capped/hello", placement: "status" });
    host.route("GET", "/hello", async (ctx, c) =>
      c.json({ org: ctx.org.id, kind: ctx.principal.kind }),
    );
    host.route("GET", "/me", async (ctx, c) =>
      c.json({ email: (await ctx.services.callerEmail()) ?? null }),
    );
  },
});

describe("extensions", () => {
  it("without any, nothing changes: no menu, and /v1/x is not there", async () => {
    api = await testApi();
    const s = await api.call<{ extensions?: unknown }>("GET", "/v1/session");
    expect(s.status).toBe(200);
    expect(s.body.extensions).toEqual([]);
    expect((await api.call("GET", "/v1/x")).status).toBe(404);
  });

  it("a guard refuses over REST and MCP; events, menu and routes reach the extension", async () => {
    api = await testApi({ extensions: [capped] });
    expect((await api.call("POST", "/v1/deals", { title: "One" })).status).toBe(201);
    expect((await api.call("POST", "/v1/deals", { title: "Two" })).status).toBe(201);
    const third = await api.call<{ error: { code: string } }>("POST", "/v1/deals", {
      title: "Three",
    });
    expect(third.status).toBe(402);
    expect(third.body.error.code).toBe("limit_reached");

    const mcp = await api.app.request("/v1/mcp", {
      method: "POST",
      headers: {
        "X-Org-Id": "org_dev",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "quillpath_create_deal", arguments: { title: "Four" } },
      }),
    });
    const rpc = (await mcp.json()) as {
      result: { isError?: boolean; content: { text: string }[] };
    };
    expect(rpc.result.isError).toBe(true);
    expect(rpc.result.content[0]!.text).toContain("limit_reached");

    await new Promise((r) => setTimeout(r, 20));
    expect(seen.filter((t) => t === "deal.created")).toHaveLength(2);

    const s = await api.call<{ extensions: { id: string; href: string }[] }>("GET", "/v1/session");
    expect(s.body.extensions.map((e) => e.id)).toEqual(["capped:hello", "capped:plan"]);
    const hello = await api.call<{ org: string; kind: string }>("GET", "/v1/x/capped/hello");
    expect(hello.body).toEqual({ org: "org_dev", kind: "human" });
    expect(
      (await api.call("GET", "/v1/x/capped/hello", undefined, { headers: { "X-Org-Id": "" } }))
        .status,
    ).not.toBe(200);
  });

  it("callerEmail: the address of the person signed in, each their own", async () => {
    api = await testApi({ extensions: [capped] });
    expect((await api.call("GET", "/v1/x/capped/me")).body).toEqual({
      email: "owner@dev.quillpath.test",
    });
    const member = await api.call("GET", "/v1/x/capped/me", undefined, { user: "usr_dev_member" });
    expect(member.body).toEqual({ email: "member@dev.quillpath.test" });
  });

  it("opensDeals counts what an operation would open: new, reopened, batched, undone", async () => {
    const counts: string[] = [];
    const watch = defineExtension<ExtensionServices>({
      name: "watch",
      version: "0.0.1",
      description: "Counts",
      api_version: 1,
      setup(host) {
        for (const op of ["create_deal", "update_deal", "upsert_deals", "undo"])
          host.before(op, async (ctx) => {
            counts.push(`${op}:${await ctx.services.opensDeals()}`);
          });
      },
    });
    api = await testApi({ extensions: [watch] });
    const a = await api.call<{ dealId: string }>("POST", "/v1/deals", { title: "A" });
    const lost = await api.call<{ commandId: string }>("PATCH", `/v1/deals/${a.body.dealId}`, {
      stage: "lost",
    });
    await api.call("PATCH", `/v1/deals/${a.body.dealId}`, { title: "A2" });
    await api.call("PATCH", `/v1/deals/${a.body.dealId}`, { stage: "talking" });
    await api.call("PATCH", `/v1/deals/${a.body.dealId}`, { stage: "won" });
    const batch = (ids: string[], stage?: string) => ({
      items: ids.map((id) => ({
        external: { system: "crm", id },
        title: id,
        ...(stage ? { stage } : {}),
      })),
    });
    await api.call("POST", "/v1/deals/upsert", batch(["1", "2", "3"]));
    await api.call("POST", "/v1/deals/upsert", batch(["1", "2"], "lost"));
    await api.call("POST", "/v1/deals/upsert", batch(["1", "4"], "proposal"));
    await api.call("POST", `/v1/commands/${lost.body.commandId}/undo`);
    expect(counts).toEqual([
      "create_deal:1",
      "update_deal:0",
      "update_deal:0",
      "update_deal:1",
      "update_deal:0",
      "upsert_deals:3",
      "upsert_deals:0",
      "upsert_deals:2",
      "undo:1",
    ]);
    // Input core would refuse is not walked (B4): a batch past MAX_BATCH counts 0, then fails.
    counts.length = 0;
    const big = batch(Array.from({ length: 101 }, (_, n) => `b${n}`));
    expect((await api.call("POST", "/v1/deals/upsert", big)).status).toBe(400);
    expect(counts).toEqual(["upsert_deals:0"]);
    // And a body over 1 MB is refused before anything reads it.
    const huge = await api.call("POST", "/v1/deals", { title: "x".repeat(1_100_000) });
    expect(huge.status).toBe(413);
  });
});
