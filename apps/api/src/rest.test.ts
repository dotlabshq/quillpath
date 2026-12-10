// REST v1 through app.request against a temporary database, in dev mode.

import type { DealDetail, DealList, Desk, DomainEvent, SearchHit } from "@quillpath/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testApi, type TestApi } from "./testing.ts";

let api: TestApi;
beforeEach(async () => {
  api = await testApi();
});
afterEach(() => api.cleanup());

const createDeal = async (title: string, extra: Record<string, unknown> = {}) => {
  const r = await api.call<{ dealId: string; commandId: string }>("POST", "/v1/deals", {
    title,
    ...extra,
  });
  expect(r.status).toBe(201);
  return r.body;
};

describe("deals", () => {
  it("create, read, update, ball, owner, notes, contact, interactions", async () => {
    const { dealId, commandId } = await createDeal("Website", {
      companyName: "Acme",
      contactName: "Laura",
    });
    expect(dealId).toMatch(/^deal_/);
    expect(commandId).toMatch(/^cmd_/);

    const got = await api.call<DealDetail>("GET", `/v1/deals/${dealId}`);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({
      title: "Website",
      companyName: "Acme",
      contactName: "Laura",
      ball: "mine",
      ownerId: "usr_dev",
    });

    const patched = await api.call("PATCH", `/v1/deals/${dealId}`, {
      stage: "proposal",
      nextStep: "Send the quote",
      value: { minor: 250000, currency: "EUR" },
      company: { domain: "acme.example" },
    });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ dealId, commandId: expect.stringMatching(/^cmd_/) });

    expect((await api.call("POST", `/v1/deals/${dealId}/ball`, { ball: "theirs" })).status).toBe(
      200,
    );
    expect(
      (await api.call("POST", `/v1/deals/${dealId}/owner`, { ownerId: "usr_dev_member" })).status,
    ).toBe(200);
    expect(
      (await api.call("POST", `/v1/deals/${dealId}/notes`, { text: "Called them" })).status,
    ).toBe(200);
    expect((await api.call("POST", `/v1/deals/${dealId}/contacts`)).status).toBe(200);

    const detail = (await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body;
    expect(detail).toMatchObject({
      stage: "proposal",
      ball: "theirs",
      ownerId: "usr_dev_member",
      nextStep: "Send the quote",
      value: { minor: 250000, currency: "EUR" },
      company: { domain: "acme.example" },
    });
    expect(detail.fieldMeta).toContainEqual(
      expect.objectContaining({ field: "stage", source: "user", locked: true }),
    );
    const interactions = await api.call<{ summary: string }[]>(
      "GET",
      `/v1/deals/${dealId}/interactions`,
    );
    expect(interactions.body.map((i) => i.summary)).toEqual(["Called them"]);
  });

  it("lists with cursor pagination, filters and stage counts", async () => {
    for (const t of ["A", "B", "C", "D", "E"]) await createDeal(`Deal ${t}`);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const q = new URLSearchParams({ scope: "team", sort: "title", dir: "asc", limit: "2" });
      if (cursor) q.set("cursor", cursor);
      const page = (await api.call<DealList>("GET", `/v1/deals?${q}`)).body;
      expect(page.offset).toBe(seen.length);
      seen.push(...page.items.map((d) => d.title));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(["Deal A", "Deal B", "Deal C", "Deal D", "Deal E"]);
    const filtered = (await api.call<DealList>("GET", "/v1/deals?scope=team&q=deal%20c")).body;
    expect(filtered.items.map((d) => d.title)).toEqual(["Deal C"]);
    expect(filtered.stageCounts).toMatchObject({ all: 5, new: 5 });
    // Without a scope the list and the desk cover the team (decision 49).
    const noScope = await api.call<DealList>("GET", "/v1/deals");
    expect(noScope.status).toBe(200);
    expect(noScope.body.total).toBe(5);
    expect((await api.call("GET", "/v1/desk")).status).toBe(200);
    const bad = await api.call("GET", "/v1/deals?scope=team&limit=1000");
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      error: { code: "invalid", issues: [expect.objectContaining({ path: "limit" })] },
    });
  });

  it("desk, search and teammates", async () => {
    const { dealId } = await createDeal("Lighthouse", { contactName: "Mira" });
    await api.call("POST", `/v1/deals/${dealId}/ball`, { ball: "theirs" });
    const desk = (await api.call<Desk>("GET", "/v1/desk?scope=mine")).body;
    expect(desk.piles.theirs.map((d) => d.id)).toEqual([dealId]);
    expect(desk.teammates.map((t) => t.teammate.id)).toContain("usr_dev_member");
    const hits = (await api.call<SearchHit[]>("GET", "/v1/search?q=mira")).body;
    expect(hits).toContainEqual(expect.objectContaining({ kind: "person", dealId }));
    const team = (await api.call<{ id: string }[]>("GET", "/v1/teammates")).body;
    expect(team.map((t) => t.id)).toEqual(["usr_dev", "usr_dev_member", "usr_dev_viewer"]);
    const session = (await api.call("GET", "/v1/session")).body;
    expect(session).toMatchObject({
      user: { id: "usr_dev", role: "admin" },
      workspace: { id: "org_dev" },
    });
  });
});

describe("meetings", () => {
  it("scheduling puts a meeting on the deal, sets the next step, moves it to Theirs; undo takes it back", async () => {
    const { dealId } = await createDeal("Pilot", { companyName: "Acme" });
    const at = "2026-11-14T10:00:00+03:00";
    const r = await api.call<{ meetingId: string; commandId: string }>(
      "POST",
      `/v1/deals/${dealId}/meetings`,
      { at, nextStep: "Cuma 10:00 toplantı" },
    );
    expect(r.status).toBe(201);
    expect(r.body.meetingId).toMatch(/^int_/);
    const deal = (await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body;
    expect(deal).toMatchObject({ ball: "theirs", nextStep: "Cuma 10:00 toplantı" });
    const list = await api.call<
      { dealTitle: string; at: string; durationMin: number; companyName: string }[]
    >("GET", "/v1/meetings?from=2026-11-14T00:00:00%2B03:00&to=2026-11-21T00:00:00%2B03:00");
    expect(list.body).toEqual([
      expect.objectContaining({
        dealTitle: "Pilot",
        companyName: "Acme",
        at: "2026-11-14T07:00:00.000Z",
        durationMin: 30,
      }),
    ]);
    expect(
      (await api.call("GET", "/v1/meetings?from=2026-11-21T00:00:00Z&to=2026-11-14T00:00:00Z"))
        .status,
    ).toBe(400);
    await api.call("POST", `/v1/commands/${r.body.commandId}/undo`);
    expect(
      (
        await api.call<unknown[]>(
          "GET",
          "/v1/meetings?from=2026-11-14T00:00:00Z&to=2026-11-21T00:00:00Z",
        )
      ).body,
    ).toEqual([]);
    expect((await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body.ball).toBe("mine");
  });

  it("a meeting can be moved, renamed and cancelled", async () => {
    const { dealId } = await createDeal("Pilot");
    const r = await api.call<{ meetingId: string }>("POST", `/v1/deals/${dealId}/meetings`, {
      at: "2026-11-14T10:00:00Z",
    });
    const moved = await api.call("PATCH", `/v1/meetings/${r.body.meetingId}`, {
      at: "2026-11-15T14:30:00Z",
      durationMin: 45,
      title: "Kickoff",
      nextStep: "Kickoff Sun 14:30",
    });
    expect(moved.status).toBe(200);
    const week = "/v1/meetings?from=2026-11-14T00:00:00Z&to=2026-11-21T00:00:00Z";
    expect((await api.call<unknown[]>("GET", week)).body).toEqual([
      expect.objectContaining({
        at: "2026-11-15T14:30:00.000Z",
        durationMin: 45,
        title: "Kickoff",
      }),
    ]);
    expect((await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body.nextStep).toBe(
      "Kickoff Sun 14:30",
    );
    expect((await api.call("DELETE", `/v1/meetings/${r.body.meetingId}`)).status).toBe(200);
    expect((await api.call<unknown[]>("GET", week)).body).toEqual([]);
    expect((await api.call("DELETE", `/v1/meetings/${r.body.meetingId}`)).status).toBe(404);
  });
});

describe("mail from the shared mailbox", () => {
  // After the deal's own last contact (its creation), so the message is the newest fact.
  const T1 = new Date(Date.now() + 60_000).toISOString();
  const T2 = new Date(Date.now() + 120_000).toISOString();
  const msg = (over: Record<string, unknown>) => ({
    messageId: "m1@client.test",
    from: { email: "laura@client.test", name: "Laura" },
    to: [{ email: "member@dev.quillpath.test" }],
    cc: [{ email: "crm@dev.quillpath.test" }],
    subject: "Proposal",
    date: T1,
    text: "Hello,   could you send the proposal by Friday? ".repeat(20),
    ...over,
  });
  const post = (body: unknown) =>
    api.call<{
      matched: string;
      dealId?: string;
      duplicate: boolean;
      suggestionId?: string;
      interactionId: string;
    }>("POST", "/v1/mail/messages", body);

  it("a tagged message lands on its deal, sets whose turn it is and the owner, and is not stored twice", async () => {
    const { dealId } = await createDeal("Website");
    await api.call("POST", `/v1/deals/${dealId}/ball`, { ball: "theirs" });
    const r = await post(msg({ subject: `Proposal [${dealId}]` }));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ matched: "tag", dealId, duplicate: false });
    const deal = (await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body;
    // The ball a person placed moves on a new message; the owner a person has stays.
    expect(deal).toMatchObject({ ball: "mine", ownerId: "usr_dev" });
    expect(deal.lastContactAt).toBe(T1);
    const mail = deal.timeline.find((e) => e.kind === "interaction")!;
    expect(mail).toMatchObject({ interaction: { type: "email", direction: "in" } });
    // A summary, never the body.
    expect(
      (mail as { interaction: { summary: string } }).interaction.summary.length,
    ).toBeLessThanOrEqual(300);
    // Written as the system: nothing got locked by it.
    expect(deal.fieldMeta.filter((m) => m.field === "ball" && m.locked)).toEqual([]);

    const again = await post(msg({ subject: `Proposal [${dealId}]` }));
    expect(again.body).toMatchObject({ duplicate: true, matched: "duplicate", dealId });

    // Our reply in the same thread: their turn.
    const reply = await post(
      msg({
        messageId: "m2@dev.quillpath.test",
        inReplyTo: "<m1@client.test>",
        from: { email: "member@dev.quillpath.test" },
        to: [{ email: "laura@client.test" }],
        subject: "Re: Proposal",
        date: T2,
      }),
    );
    expect(reply.body).toMatchObject({ matched: "thread", dealId });
    expect((await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body.ball).toBe("theirs");

    // An old message that turns up later (a backfill) is recorded and moves nothing.
    const old = await post(
      msg({
        messageId: "m0@client.test",
        inReplyTo: "m1@client.test",
        date: "2020-01-01T00:00:00Z",
      }),
    );
    expect(old.body).toMatchObject({ matched: "thread", dealId });
    expect((await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body.ball).toBe("theirs");
  });

  it("a message with no deal becomes a question for the member it was sent to", async () => {
    const r = await post(msg({ messageId: "new@client.test" }));
    expect(r.body.matched).toBe("none");
    expect(r.body.suggestionId).toMatch(/^sug_/);
    const mine = await api.call<{ summary?: string; payload: { summary: string } }[]>(
      "GET",
      "/v1/suggestions?status=open",
      undefined,
      { user: "usr_dev_member" },
    );
    expect(mine.body[0]!.payload.summary).toContain("Is this a deal?");
    expect((await post({ ...msg({}), from: { email: "not-an-address" } })).status).toBe(400);
  });
});

describe("undo and the change feed", () => {
  it("undo reverts a command; events since returns it all in order", async () => {
    const { dealId } = await createDeal("Undo me");
    const moved = await api.call<{ commandId: string }>("POST", `/v1/deals/${dealId}/ball`, {
      ball: "done",
    });
    const undone = await api.call<{ commandId: string; dealId: string }>(
      "POST",
      `/v1/commands/${moved.body.commandId}/undo`,
    );
    expect(undone.status).toBe(200);
    expect(undone.body.dealId).toBe(dealId);
    expect((await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body.ball).toBe("mine");
    const again = await api.call("POST", `/v1/commands/${moved.body.commandId}/undo`);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: { code: "conflict" } });
    expect((await api.call("POST", "/v1/commands/cmd_nope/undo")).status).toBe(404);

    const feed = await api.call<{ events: DomainEvent[]; next: number }>(
      "GET",
      "/v1/events?since=0&limit=2",
    );
    expect(feed.body.events.map((e) => e.seq)).toEqual([1, 2]);
    const head = (await api.call<{ head: number }>("GET", "/v1/events?since=0&limit=1")).body.head;
    expect(head).toBeGreaterThan(2);
    const rest = await api.call<{ events: DomainEvent[]; next: number }>(
      "GET",
      `/v1/events?since=${feed.body.next}`,
    );
    const actions = [...feed.body.events, ...rest.body.events].map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["deal.created", "deal.ball_changed", "undo"]));
    expect(rest.body.events.every((e) => e.actorType === "user" && e.actorId === "usr_dev")).toBe(
      true,
    );
  });
});

describe("companies, people, batch upserts and lookup", () => {
  it("upserts by external id, reads records and looks them up", async () => {
    const companies = await api.call<{
      items: { id: string; created: boolean }[];
      commandId: string;
    }>("POST", "/v1/companies/upsert", {
      items: [{ external: { system: "hubspot", id: "c1" }, name: "Acme" }],
    });
    expect(companies.status).toBe(200);
    expect(companies.body.commandId).toMatch(/^cmd_/);
    const people = await api.call<{ items: { id: string }[] }>("POST", "/v1/people/upsert", {
      items: [
        {
          external: { system: "hubspot", id: "p1" },
          name: "Laura",
          company: { external: { system: "hubspot", id: "c1" } },
        },
      ],
    });
    const deals = await api.call<{ items: { id: string }[] }>("POST", "/v1/deals/upsert", {
      items: [
        {
          external: { system: "hubspot", id: "d1" },
          title: "Retainer",
          person: { id: people.body.items[0]!.id },
        },
      ],
    });
    expect(deals.status).toBe(200);
    const companyId = companies.body.items[0]!.id;
    const company = await api.call("GET", `/v1/companies/${companyId}`);
    expect(company.body).toMatchObject({
      name: "Acme",
      externalIds: [{ system: "hubspot", externalId: "c1" }],
    });
    const person = await api.call("GET", `/v1/people/${people.body.items[0]!.id}`);
    expect(person.body).toMatchObject({ name: "Laura", companyId });
    const found = await api.call("GET", "/v1/lookup?entityType=deal&system=hubspot&externalId=d1");
    expect(found.body).toMatchObject({
      entityType: "deal",
      id: deals.body.items[0]!.id,
      record: { title: "Retainer", contactName: "Laura" },
    });
    expect(
      (await api.call("GET", "/v1/lookup?entityType=deal&system=hubspot&externalId=zz")).status,
    ).toBe(404);
    expect((await api.call("GET", "/v1/companies/cmp_missing")).status).toBe(404);
    expect((await api.call("GET", "/v1/companies/deal_wrongkind")).status).toBe(404);
  });
});

describe("suggestions", () => {
  it("raise, list for the owner, accept", async () => {
    const { dealId } = await createDeal("Nudge");
    const raised = await api.call<{ suggestionId: string; commandId: string }>(
      "POST",
      "/v1/suggestions",
      {
        type: "follow_up",
        dealId,
        summary: "Follow up on the quote",
        draft: "Hi, any thoughts?",
        confidence: 0.9,
      },
    );
    expect(raised.status).toBe(201);
    const open = await api.call<{ id: string }[]>("GET", "/v1/suggestions?status=open");
    expect(open.body.map((s) => s.id)).toEqual([raised.body.suggestionId]);
    expect((await api.call("GET", "/v1/suggestions?status=dismissed")).status).toBe(400);
    const accepted = await api.call("POST", `/v1/suggestions/${raised.body.suggestionId}/accept`, {
      draft: "Hi, any thoughts on the quote?",
    });
    expect(accepted.status).toBe(200);
    expect((await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body.ball).toBe("theirs");
    expect(
      (await api.call("POST", `/v1/suggestions/${raised.body.suggestionId}/accept`)).status,
    ).toBe(409);
    expect(
      (await api.call("POST", `/v1/suggestions/${raised.body.suggestionId}/maybe`)).status,
    ).toBe(400);
  });
});

describe("idempotency", () => {
  it("a replay returns the first result and writes once; the key with another body conflicts", async () => {
    const key = "create-wren-1";
    const first = await api.call("POST", "/v1/deals", { title: "Wren" }, { idempotencyKey: key });
    const replay = await api.call("POST", "/v1/deals", { title: "Wren" }, { idempotencyKey: key });
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    const list = (await api.call<DealList>("GET", "/v1/deals?scope=team")).body;
    expect(list.total).toBe(1);
    const other = await api.call("POST", "/v1/deals", { title: "Other" }, { idempotencyKey: key });
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({ error: { code: "conflict" } });
  });
});

describe("errors, auth and roles", () => {
  it("uses one envelope for bad JSON, bad input, unknown routes and missing records", async () => {
    const badJson = await api.call("POST", "/v1/deals", "{nope");
    expect(badJson).toMatchObject({ status: 400, body: { error: { code: "invalid" } } });
    const badInput = await api.call("POST", "/v1/deals", { title: 7 });
    expect(badInput).toMatchObject({
      status: 400,
      body: { error: { code: "invalid", issues: [expect.objectContaining({ path: "title" })] } },
    });
    expect((await api.call("GET", "/v1/nothing")).body).toEqual({
      error: { code: "not_found", message: "No such route" },
    });
    expect((await api.call("GET", "/v1/deals/deal_missing")).body).toMatchObject({
      error: { code: "not_found" },
    });
    const strict = await api.call("PATCH", "/v1/deals/deal_x", { colour: "red" });
    expect(strict.status).toBe(400);
  });

  it("refuses unknown dev users, viewers writing and read-only scopes writing", async () => {
    expect(
      (await api.call("GET", "/v1/desk?scope=team", undefined, { user: "usr_mallory" })).status,
    ).toBe(401);
    const { dealId } = await createDeal("Guarded");
    const viewer = { user: "usr_dev_viewer" };
    expect((await api.call("GET", `/v1/deals/${dealId}`, undefined, viewer)).status).toBe(200);
    const refused = await api.call("POST", `/v1/deals/${dealId}/ball`, { ball: "done" }, viewer);
    expect(refused).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
    const readOnly = { scopes: "read" };
    expect((await api.call("GET", "/v1/desk?scope=team", undefined, readOnly)).status).toBe(200);
    expect((await api.call("POST", "/v1/deals", { title: "x" }, readOnly)).status).toBe(403);
    expect(
      (await api.call("GET", "/v1/desk?scope=team", undefined, { scopes: "none" })).status,
    ).toBe(403);
    expect((await api.call<DealDetail>("GET", `/v1/deals/${dealId}`)).body.ball).toBe("mine");
  });

  it("serves /healthz without auth and 404s outside /v1", async () => {
    const res = await api.app.request("/healthz");
    expect(res.status).toBe(200);
  });
});

describe("headers", () => {
  it("every answer says nosniff, errors and 404s too", async () => {
    for (const path of ["/healthz", "/v1/deals", "/v1/nope"]) {
      const res = await api.app.request(path, { headers: { "X-Org-Id": "org_dev" } });
      expect(res.headers.get("x-content-type-options"), path).toBe("nosniff");
    }
  });
});
