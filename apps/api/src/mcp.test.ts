// MCP round trip with the SDK's own client over streamable HTTP, routed into
// app.request: list tools, call read and write tools, check the actor type.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testApi, type TestApi } from "./testing.ts";

let api: TestApi;
const clients: Client[] = [];

beforeEach(async () => {
  api = await testApi();
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  api.cleanup();
});

async function connect(headers: Record<string, string> = {}): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/v1/mcp"), {
    requestInit: { headers: { "X-Org-Id": "org_dev", ...headers } },
    fetch: (url, init) => Promise.resolve(api.app.request(url.toString(), init)),
  });
  const client = new Client({ name: "quillpath-test", version: "0.0.0" });
  await client.connect(transport);
  clients.push(client);
  return client;
}

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
const json = (r: unknown) =>
  JSON.parse((r as ToolResult).content[0]!.text) as Record<string, unknown>;

describe("MCP at /v1/mcp", () => {
  it("lists the agent tool set, generated from core's schemas", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "quillpath_whoami",
        "quillpath_get_desk",
        "quillpath_search",
        "quillpath_changes_since",
        "quillpath_lookup_external",
        "quillpath_upsert_companies",
        "quillpath_upsert_people",
        "quillpath_upsert_deals",
        "quillpath_raise_suggestion",
        "quillpath_create_deal",
        "quillpath_undo",
      ]),
    );
    // Deciding a suggestion is a person's step, not a tool.
    expect(names).not.toContain("quillpath_act_on_suggestion");
    const upsert = tools.find((t) => t.name === "quillpath_upsert_deals")!;
    expect(upsert.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true });
    const props = upsert.inputSchema.properties as Record<string, unknown>;
    expect(Object.keys(props)).toEqual(
      expect.arrayContaining(["items", "provenance", "idempotencyKey"]),
    );
    const desk = tools.find((t) => t.name === "quillpath_get_desk")!;
    expect(desk.inputSchema.properties).toMatchObject({ scope: { enum: ["mine", "team"] } });
  });

  it("calls a write and a read tool; writes are recorded with actor type mcp", async () => {
    const client = await connect();
    const created = await client.callTool({
      name: "quillpath_create_deal",
      arguments: { title: "From an agent", companyName: "Acme" },
    });
    expect((created as ToolResult).isError).toBeFalsy();
    const { dealId, commandId } = json(created) as { dealId: string; commandId: string };
    expect(commandId).toMatch(/^cmd_/);

    const found = json(
      await client.callTool({ name: "quillpath_search", arguments: { q: "agent" } }),
    );
    expect(found).toEqual([expect.objectContaining({ kind: "deal", dealId })]);

    const feed = json(
      await client.callTool({ name: "quillpath_changes_since", arguments: { since: 0 } }),
    ) as {
      events: { actorType: string; actorId: string }[];
    };
    expect(feed.events.length).toBeGreaterThan(0);
    expect(feed.events.every((e) => e.actorType === "mcp" && e.actorId === "usr_dev")).toBe(true);

    // The same deal is visible over REST.
    expect((await api.call("GET", `/v1/deals/${dealId}`)).body).toMatchObject({
      title: "From an agent",
    });
  });

  it("upserts idempotently, raises a suggestion and reports core errors as tool errors", async () => {
    const client = await connect();
    const args = {
      items: [{ external: { system: "hubspot", id: "d9" }, title: "Synced", ownerId: "usr_dev" }],
      idempotencyKey: "sync-1",
    };
    const first = json(await client.callTool({ name: "quillpath_upsert_deals", arguments: args }));
    const again = json(await client.callTool({ name: "quillpath_upsert_deals", arguments: args }));
    expect(again).toEqual(first);
    const dealId = (first["items"] as { id: string }[])[0]!.id;

    const raised = json(
      await client.callTool({
        name: "quillpath_raise_suggestion",
        arguments: {
          type: "follow_up",
          dealId,
          summary: "Nudge them",
          draft: "Hi!",
          confidence: 0.85,
        },
      }),
    );
    expect(raised["suggestionId"]).toMatch(/^sug_/);
    const open = await api.call<{ id: string }[]>("GET", "/v1/suggestions");
    expect(open.body.map((s) => s.id)).toEqual([raised["suggestionId"]]);
    // Raising sent nothing and moved nothing.
    expect((await api.call("GET", `/v1/deals/${dealId}`)).body).toMatchObject({ ball: "mine" });

    const missing = (await client.callTool({
      name: "quillpath_get_deal",
      arguments: { id: "deal_missing" },
    })) as ToolResult;
    expect(missing.isError).toBe(true);
    expect(json(missing)).toMatchObject({ error: { code: "not_found" } });
  });

  it("uses the same principal: a viewer's write is refused", async () => {
    const client = await connect({ "X-Dev-User": "usr_dev_viewer" });
    const who = json(await client.callTool({ name: "quillpath_whoami", arguments: {} }));
    expect(who).toMatchObject({ principal: { actorType: "mcp", role: "viewer" } });
    const refused = (await client.callTool({
      name: "quillpath_create_deal",
      arguments: { title: "Nope" },
    })) as ToolResult;
    expect(refused.isError).toBe(true);
    expect(json(refused)).toMatchObject({ error: { code: "forbidden" } });
    expect(
      json(await client.callTool({ name: "quillpath_get_desk", arguments: { scope: "team" } })),
    ).toHaveProperty("piles");
  });

  it("refuses unauthenticated requests and GET", async () => {
    const res = await api.app.request("/v1/mcp", {
      method: "POST",
      headers: { "X-Dev-User": "usr_nobody", "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(401);
    expect((await api.app.request("/v1/mcp", { headers: { "X-Org-Id": "org_dev" } })).status).toBe(
      405,
    );
  });
});
