// Two orgs over HTTP (invariant 1): what org B writes is invisible to org A on
// every read route, and A's writes aimed at B's ids fail and change nothing.

import type { DomainEvent } from "@quillpath/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApi, type TestApi } from "./testing.ts";

const A = { org: "org_alpha" };
const B = { org: "org_bravo" };

let api: TestApi;
const b: Record<string, string> = {};

beforeAll(async () => {
  api = await testApi();
  await api.call("POST", "/v1/deals", { title: "alpha deal", companyName: "alpha co" }, A);
  const deal = await api.call<{ dealId: string; commandId: string }>(
    "POST",
    "/v1/deals",
    { title: "bravo deal", companyName: "bravo co", contactName: "bravo person" },
    B,
  );
  b["deal"] = deal.body.dealId;
  b["command"] = deal.body.commandId;
  const company = await api.call<{ items: { id: string }[] }>(
    "POST",
    "/v1/companies/upsert",
    { items: [{ external: { system: "crm", id: "shared-1" }, name: "bravo upserted" }] },
    B,
  );
  b["company"] = company.body.items[0]!.id;
  await api.call("POST", `/v1/deals/${b["deal"]}/notes`, { text: "bravo note" }, B);
  const s = await api.call<{ suggestionId: string }>(
    "POST",
    "/v1/suggestions",
    { type: "question", summary: "bravo question", confidence: 0.9 },
    B,
  );
  b["suggestion"] = s.body.suggestionId;
});
afterAll(() => api.cleanup());

function expectNoLeak(value: unknown) {
  const text = JSON.stringify(value);
  expect(text.toLowerCase()).not.toContain("bravo");
  for (const id of Object.values(b)) expect(text).not.toContain(id);
}

describe("two orgs over HTTP", () => {
  it("read routes return nothing of the other org", async () => {
    const lists = [
      "/v1/desk?scope=team",
      "/v1/deals?scope=team&limit=100",
      "/v1/deals?scope=team&q=bravo",
      "/v1/search?q=bravo",
      "/v1/events?since=0&limit=500",
      "/v1/suggestions",
      "/v1/teammates",
      "/v1/session",
    ];
    for (const path of lists) {
      const r = await api.call("GET", path, undefined, A);
      expect(r.status, path).toBe(200);
      expectNoLeak(r.body);
    }
    const events = (
      await api.call<{ events: DomainEvent[] }>("GET", "/v1/events?since=0", undefined, A)
    ).body.events;
    expect(events.length).toBeGreaterThan(0);

    for (const path of [
      `/v1/deals/${b["deal"]}`,
      `/v1/deals/${b["deal"]}/interactions`,
      `/v1/companies/${b["company"]}`,
      "/v1/lookup?entityType=company&system=crm&externalId=shared-1",
    ]) {
      const r = await api.call("GET", path, undefined, A);
      expect(r.status, path).toBe(404);
      // The message may echo the id the caller sent; nothing of B's data comes back.
      expect(JSON.stringify(r.body).toLowerCase()).not.toContain("bravo");
    }
  });

  it("writes aimed at the other org's ids fail and leave it unchanged", async () => {
    const before = await api.call("GET", "/v1/events?since=0&limit=500", undefined, B);
    const attempts: [string, string, unknown][] = [
      ["PATCH", `/v1/deals/${b["deal"]}`, { title: "hijacked" }],
      ["POST", `/v1/deals/${b["deal"]}/ball`, { ball: "done" }],
      ["POST", `/v1/deals/${b["deal"]}/notes`, { text: "x" }],
      ["POST", `/v1/deals/${b["deal"]}/contacts`, undefined],
      ["POST", `/v1/suggestions/${b["suggestion"]}/accept`, undefined],
      ["POST", `/v1/commands/${b["command"]}/undo`, undefined],
      [
        "POST",
        "/v1/suggestions",
        { type: "follow_up", dealId: b["deal"], summary: "x", draft: "y", confidence: 1 },
      ],
      [
        "POST",
        "/v1/people/upsert",
        {
          items: [
            { external: { system: "crm", id: "p" }, name: "x", company: { id: b["company"] } },
          ],
        },
      ],
    ];
    for (const [method, path, body] of attempts) {
      const r = await api.call(method, path, body, A);
      // not_found, or invalid where the other org's id is a reference inside the body.
      expect([400, 404], `${method} ${path}`).toContain(r.status);
    }
    // The same external id in A is a new record of A's, not B's.
    const mine = await api.call<{ items: { id: string; created: boolean }[] }>(
      "POST",
      "/v1/companies/upsert",
      { items: [{ external: { system: "crm", id: "shared-1" }, name: "alpha upserted" }] },
      A,
    );
    expect(mine.body.items[0]).toMatchObject({ created: true });
    expect(mine.body.items[0]!.id).not.toBe(b["company"]);
    expect(await api.call("GET", "/v1/events?since=0&limit=500", undefined, B)).toEqual(before);
    const deal = await api.call("GET", `/v1/deals/${b["deal"]}`, undefined, B);
    expect(deal.body).toMatchObject({ title: "bravo deal", ball: "mine" });
  });
});
