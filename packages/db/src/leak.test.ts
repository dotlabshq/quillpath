// Cross-tenant leak test (invariant 1, architecture §3 rule 2). Two orgs get a
// row in every table. Then, from org A: every table's door helpers, every
// service read, and every service write aimed at org B's ids. Nothing of B may
// come back, and B must be unchanged. A table without a reader here fails the
// coverage check, so a new table cannot skip this test.

import {
  createServices,
  listDirectory,
  type ServiceContext,
  type Services,
  type Teammate,
} from "@quillpath/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { internalsOf } from "./connect.ts";
import { forOrg, orgsWithActiveWebhooks, type OrgDb } from "./org.ts";
import { TABLES } from "./schema.ts";
import { openTempDatabase, type TempDatabase } from "./testing.ts";

const A = "org_alpha";
const B = "org_bravo";
const TEAM: Record<string, Teammate[]> = {
  [A]: [{ id: "usr_alpha", name: "Alpha", role: "admin" }],
  [B]: [{ id: "usr_bravo", name: "Bravo", role: "admin" }],
};
const T0 = "2026-11-10T12:00:00.000Z";

interface Seeded {
  marker: string;
  deal: string;
  company: string;
  person: string;
  interaction: string;
  suggestion: string;
  command: string;
  commitment: string;
  meeting: string;
  merge: string;
  job: string;
  externalSystem: string;
  externalId: string;
  redirectFrom: string;
  idempotencyKey: string;
  webhook: string;
  delivery: string;
}

/** One row in every table for `orgId`. Text carries the org's marker word. */
async function seed(svc: Services, store: OrgDb, orgId: string, marker: string): Promise<Seeded> {
  const ctx: ServiceContext = { orgId, actor: { id: TEAM[orgId]![0]!.id, type: "user" } };
  const company = `cmp_${marker}`;
  const person = `per_${marker}`;
  const deal = `deal_${marker}`;
  await store.put("company", {
    id: company,
    name: `${marker} company`,
    domain: `${marker}.example`,
  });
  await store.put("person", {
    id: person,
    name: `${marker} person`,
    email: `x@${marker}.example`,
    companyId: company,
  });
  await store.put("deal", {
    id: deal,
    title: `${marker} deal`,
    stage: "proposal",
    ball: "mine",
    ownerId: ctx.actor.id,
    companyId: company,
    primaryPersonId: person,
    nextStep: `${marker} next`,
    waitingSince: T0,
    lastContactAt: T0,
    createdAt: T0,
  });
  await store.put("interaction", {
    id: `int_${marker}`,
    dealId: deal,
    type: "email",
    occurredAt: T0,
    summary: `${marker} mail`,
    sourceRef: `gmail:${marker}`,
    shared: true,
  });
  await store.put("suggestion", {
    id: `sug_${marker}`,
    dealId: deal,
    userId: ctx.actor.id,
    type: "meeting_brief",
    payload: { summary: `${marker} brief`, brief: [`${marker} point`] },
    evidence: [],
    confidence: 0.9,
    status: "open",
    edited: false,
    createdAt: T0,
  });
  await store.putFieldMeta({
    entityId: deal,
    field: "stage",
    source: "system",
    locked: false,
    reason: `${marker} why`,
  });
  // events, idempotency keys and external ids through the services
  const { commandId } = await svc.updateDeal(
    ctx,
    { id: deal, nextStep: `${marker} step` },
    { idempotencyKey: `idem_${marker}` },
  );
  await svc.upsertCompanies(ctx, {
    items: [{ external: { system: "crm", id: `ext_${marker}` }, name: `${marker} ext` }],
  });
  const commitment = await store.commitments.add({
    dealId: deal,
    who: "us",
    text: `${marker} promise`,
    status: "open",
  });
  const meeting = await store.meetings.add({
    dealId: deal,
    startsAt: T0,
    durationMin: 30,
    calendarEventRef: `gcal:${marker}`,
  });
  const merge = await store.mergeCandidates.add({
    entityA: company,
    entityB: `cmp_${marker}2`,
    confidence: 0.7,
  });
  const job = await store.jobs.enqueue({ type: "sync", payload: { marker } });
  await store.redirects.add(`deal_${marker}old`, deal);
  const { webhook } = await svc.createWebhook(ctx, {
    url: `https://${marker}.example/hook`,
    description: `${marker} hook`,
  });
  const delivery = `whd_${marker}`;
  await store.webhooks.addDelivery({
    id: delivery,
    webhookId: webhook.id,
    eventId: null,
    eventSeq: null,
    action: `${marker}.ping`,
    attempt: 1,
    status: "ok",
    httpStatus: 200,
    durationMs: 5,
    createdAt: T0,
  });
  // A calendar feed for the org's person, under the org's marker as user and token hash.
  await store.calendarFeeds.set(`usr_${marker}`, `hash_${marker}`);
  return {
    marker,
    deal,
    company,
    person,
    interaction: `int_${marker}`,
    suggestion: `sug_${marker}`,
    command: commandId,
    commitment,
    meeting,
    merge,
    job,
    externalSystem: "crm",
    externalId: `ext_${marker}`,
    redirectFrom: `deal_${marker}old`,
    idempotencyKey: `idem_${marker}`,
    webhook: webhook.id,
    delivery,
  };
}

/**
 * For each table: everything org A can read of it through the door, given B's
 * ids to try. The result is checked for B's ids and B's marker word.
 */
const READERS: Record<string, (a: OrgDb, b: Seeded) => Promise<unknown>> = {
  calendar_feeds: async (a, b) => [
    await a.calendarFeeds.forUser(`usr_${b.marker}`),
    await a.calendarFeeds.userForToken(`hash_${b.marker}`),
  ],
  companies: async (a, b) => [
    await a.get("company", b.company),
    (await a.search([b.marker], 50)).deals,
  ],
  people: async (a, b) => [
    await a.get("person", b.person),
    (await a.search([b.marker], 50)).people,
  ],
  deals: async (a, b) => [
    await a.get("deal", b.deal),
    await a.dealSummary(b.deal),
    await a.queryDeals({ sort: "title", dir: "asc", limit: 100 }),
    await a.queryDeals({ sort: "stage", dir: "desc", limit: 100, text: b.marker }),
    await a.stageCounts(),
    await a.deskDeals(undefined, "2000-01-01T00:00:00.000Z"),
    [...(await a.mineCounts()).entries()],
    await a.ownerIds(),
  ],
  interactions: async (a, b) => [
    await a.get("interaction", b.interaction),
    await a.interactionsForDeal(b.deal),
  ],
  suggestions: async (a, b) => [
    await a.get("suggestion", b.suggestion),
    await a.suggestions({}),
    await a.suggestions({ dealId: b.deal }),
    await a.suggestions({ userId: "usr_bravo" }),
  ],
  field_meta: async (a, b) => a.fieldMeta([b.deal, b.company, b.person]),
  events: async (a, b) => [
    await a.eventsSince(0, 1000),
    await a.eventsForCommand(b.command),
    await a.eventsForEntity(b.deal),
  ],
  external_ids: async (a, b) => {
    const id = await a.findExternalId("company", b.externalSystem, b.externalId);
    return [id, id ? await a.externalIdsFor(id) : [], await a.externalIdsFor(b.company)];
  },
  id_redirects: async (a, b) => a.resolveRedirect(b.redirectFrom),
  idempotency_keys: async (a, b) => a.getIdempotency(b.idempotencyKey),
  commitments: async (a, b) => a.commitments.forDeal(b.deal),
  meetings: async (a, b) => a.meetings.forDeal(b.deal),
  merge_candidates: async (a) => [
    await a.mergeCandidates.list(),
    await a.mergeCandidates.list("open"),
  ],
  jobs: async (a) => [
    await a.jobs.list(),
    await a.jobs.claim("worker_alpha", 60_000, new Date("2100-01-01")),
  ],
  webhooks: async (a, b) => [await a.webhooks.list(), await a.webhooks.get(b.webhook)],
  webhook_deliveries: async (a, b) => [
    await a.webhooks.deliveries(b.webhook, 100),
    ...(await Promise.all((await a.webhooks.list()).map((w) => a.webhooks.deliveries(w.id, 100)))),
  ],
  search_fts: async (a, b) => a.search([b.marker], 50),
};

let t: TempDatabase;
let svc: Services;
let a: OrgDb;
let b: OrgDb;
let seededA: Seeded;
let seededB: Seeded;
const ctxA: ServiceContext = { orgId: A, actor: { id: "usr_alpha", type: "user" } };

function bravoIds(s: Seeded): string[] {
  return [
    s.deal,
    s.company,
    s.person,
    s.interaction,
    s.suggestion,
    s.command,
    s.commitment,
    s.meeting,
    s.merge,
    s.job,
    s.webhook,
    s.delivery,
  ];
}

function expectNoLeak(value: unknown) {
  const text = JSON.stringify(value) ?? "";
  expect(text.toLowerCase()).not.toContain("bravo");
  for (const id of bravoIds(seededB)) expect(text).not.toContain(id);
}

beforeAll(async () => {
  t = await openTempDatabase();
  svc = createServices({
    open: (orgId) => forOrg(t.db, orgId),
    directory: listDirectory(async (orgId) => TEAM[orgId] ?? []),
    now: () => new Date(T0),
  });
  a = forOrg(t.db, A);
  b = forOrg(t.db, B);
  seededA = await seed(svc, a, A, "alpha");
  seededB = await seed(svc, b, B, "bravo");
});

afterAll(() => t.cleanup());

describe("cross-tenant isolation", () => {
  it("every table has org_id first in its primary key and in every index", async () => {
    const client = await internalsOf(t.db).client();
    const tables = (
      await client.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_\\_%' ESCAPE '\\' AND name NOT LIKE 'search_fts_%' ORDER BY name",
      )
    ).rows.map((r) => String(r["name"]));
    expect(tables.filter((n) => n !== "search_fts").sort()).toEqual(Object.keys(TABLES).sort());
    for (const table of tables) {
      if (table === "search_fts") continue; // virtual: org_id is a column, filtered in every query
      const cols = (await client.execute(`PRAGMA table_info(${table})`)).rows;
      expect(
        cols.some((c) => c["name"] === "org_id" && Number(c["notnull"]) === 1),
        table,
      ).toBe(true);
      const pk = cols
        .filter((c) => Number(c["pk"]) > 0)
        .sort((x, y) => Number(x["pk"]) - Number(y["pk"]));
      expect(pk[0]?.["name"], `${table} primary key`).toBe("org_id");
      for (const idx of (await client.execute(`PRAGMA index_list(${table})`)).rows) {
        const first = (await client.execute(`PRAGMA index_info(${String(idx["name"])})`)).rows[0];
        expect(first?.["name"], `${table} index ${String(idx["name"])}`).toBe("org_id");
      }
      for (const fk of (await client.execute(`PRAGMA foreign_key_list(${table})`)).rows) {
        if (Number(fk["seq"]) === 0) expect(fk["from"], `${table} foreign key`).toBe("org_id");
      }
    }
  });

  it("covers every table with a door reader", async () => {
    const client = await internalsOf(t.db).client();
    const tables = (
      await client.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_\\_%' ESCAPE '\\' AND name NOT LIKE 'search_fts_%'",
      )
    ).rows.map((r) => String(r["name"]));
    expect(tables.length).toBeGreaterThan(14);
    for (const table of tables)
      expect(Object.keys(READERS), `no leak reader for ${table}`).toContain(table);
  });

  it("each org has a row in every table (the test is not vacuous)", async () => {
    const client = await internalsOf(t.db).client();
    for (const table of Object.keys(TABLES)) {
      for (const org of [A, B]) {
        const n = (
          await client.execute({
            sql: `SELECT count(*) AS n FROM ${table} WHERE org_id = ?`,
            args: [org],
          })
        ).rows[0]?.["n"];
        expect(Number(n), `${table} rows for ${org}`).toBeGreaterThan(0);
      }
    }
    const fts = (
      await client.execute({
        sql: "SELECT count(*) AS n FROM search_fts WHERE org_id = ?",
        args: [B],
      })
    ).rows[0]?.["n"];
    expect(Number(fts)).toBeGreaterThan(0);
  });

  it.each(Object.keys(READERS))("door: %s returns nothing of the other org", async (table) => {
    const result = await READERS[table]!(a, seededB);
    expectNoLeak(result);
    // The same reader does return org A's own rows, so an empty result above means something.
    expect(JSON.stringify(await READERS[table]!(a, seededA))).toContain("alpha");
  });

  it("lastSeq counts only the org's own events", async () => {
    const own = await a.eventsSince(0, 10_000);
    expect(await a.lastSeq()).toBe(own[own.length - 1]?.seq ?? 0);
    const other = await b.eventsSince(0, 10_000);
    expect(await b.lastSeq()).toBe(other[other.length - 1]?.seq ?? 0);
  });

  it("every service read returns nothing of the other org", async () => {
    const reads: unknown[] = [
      await svc.getDesk(ctxA, { scope: "team" }),
      await svc.getDesk(ctxA, { scope: "mine" }),
      await svc.search(ctxA, { q: "bravo" }),
      await svc.search(ctxA, { q: "" }),
      await svc.listSuggestions(ctxA),
      await svc.listSuggestions({ orgId: A, actor: { id: "usr_bravo", type: "user" } }),
      await svc.eventsSince(ctxA, { since: 0, limit: 500 }),
      await svc.listTeammates(ctxA),
      await svc.getDeal(ctxA, { id: seededA.deal }),
    ];
    for (const sort of ["title", "stage", "value", "nextStep", "lastContact"] as const)
      for (const dir of ["asc", "desc"] as const)
        reads.push(await svc.listDeals(ctxA, { scope: "team", sort, dir, limit: 100 }));
    reads.push(await svc.listDeals(ctxA, { scope: "team", q: "bravo" }));
    for (const r of reads) expectNoLeak(r);
    await expect(svc.getDeal(ctxA, { id: seededB.deal })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(svc.getDeal(ctxA, { id: seededB.redirectFrom })).rejects.toMatchObject({
      code: "not_found",
    });
    const refusals: [string, Promise<unknown>][] = [
      ["getCompany", svc.getCompany(ctxA, { id: seededB.company })],
      ["getPerson", svc.getPerson(ctxA, { id: seededB.person })],
      ["listInteractions", svc.listInteractions(ctxA, { id: seededB.deal })],
      [
        "lookupExternal",
        svc.lookupExternal(ctxA, {
          entityType: "company",
          system: seededB.externalSystem,
          externalId: seededB.externalId,
        }),
      ],
    ];
    for (const [name, read] of refusals)
      await expect(read, name).rejects.toMatchObject({ code: "not_found" });
    expectNoLeak(await svc.getCompany(ctxA, { id: seededA.company }));
    expectNoLeak(await svc.listInteractions(ctxA, { id: seededA.deal }));
  });

  it("writes aimed at the other org's ids fail and change nothing there", async () => {
    const before = await b.eventsSince(0, 1000);
    const dealB = await b.get("deal", seededB.deal);
    const attempts: [string, Promise<unknown>][] = [
      ["updateDeal", svc.updateDeal(ctxA, { id: seededB.deal, title: "x" })],
      ["moveBall", svc.moveBall(ctxA, { id: seededB.deal, ball: "done" })],
      ["assignOwner", svc.assignOwner(ctxA, { id: seededB.deal, ownerId: "usr_alpha" })],
      ["addNote", svc.addNote(ctxA, { id: seededB.deal, text: "x" })],
      ["logContact", svc.logContact(ctxA, { id: seededB.deal })],
      ["actOnSuggestion", svc.actOnSuggestion(ctxA, { id: seededB.suggestion, verb: "accept" })],
      ["undo", svc.undo(ctxA, { commandId: seededB.command })],
      [
        "raiseSuggestion",
        svc.raiseSuggestion(ctxA, {
          type: "follow_up",
          dealId: seededB.deal,
          summary: "x",
          draft: "y",
          confidence: 1,
        }),
      ],
      [
        "upsertPeople",
        svc.upsertPeople(ctxA, {
          items: [
            { external: { system: "crm", id: "p" }, name: "x", company: { id: seededB.company } },
          ],
        }),
      ],
      [
        "upsertDeals",
        svc.upsertDeals(ctxA, {
          items: [
            { external: { system: "crm", id: "d" }, title: "x", person: { id: seededB.person } },
          ],
        }),
      ],
      [
        "upsertDeals by B's external id",
        svc.upsertDeals(ctxA, {
          items: [
            {
              external: { system: "crm", id: "d2" },
              title: "x",
              company: { external: { system: "crm", id: seededB.externalId } },
            },
          ],
        }),
      ],
    ];
    for (const [name, attempt] of attempts) {
      await expect(attempt, name).rejects.toMatchObject({
        code: expect.stringMatching(/not_found|invalid/),
      });
    }
    // An idempotency key B used is free in A, and replaying it in A does not return B's result.
    const replay = await svc.updateDeal(
      ctxA,
      { id: seededA.deal, nextStep: "bravo step" },
      { idempotencyKey: seededB.idempotencyKey },
    );
    expect(replay.dealId).toBe(seededA.deal);
    // A's job claim cannot take B's job.
    expect(await a.jobs.claim("worker_alpha", 1000, new Date("2100-01-01"))).toBeUndefined();
    // Webhook writes and reads aimed at B's webhook fail; the door's remove and prune skip it.
    const hookB = await b.webhooks.get(seededB.webhook);
    for (const [name, attempt] of [
      ["updateWebhook", svc.updateWebhook(ctxA, { id: seededB.webhook, enabled: false })],
      ["deleteWebhook", svc.deleteWebhook(ctxA, { id: seededB.webhook })],
      ["pingWebhook", svc.pingWebhook(ctxA, { id: seededB.webhook })],
      ["listWebhookDeliveries", svc.listWebhookDeliveries(ctxA, { id: seededB.webhook })],
    ] as const)
      await expect(attempt, name).rejects.toMatchObject({ code: "not_found" });
    await a.webhooks.remove(seededB.webhook);
    await a.webhooks.pruneDeliveries(seededB.webhook, 0);
    expect(await b.webhooks.get(seededB.webhook)).toEqual(hookB);
    expect(await b.webhooks.deliveries(seededB.webhook, 10)).toHaveLength(1);
    expect(await b.eventsSince(0, 1000)).toEqual(before);
    expect(await b.get("deal", seededB.deal)).toEqual(dealB);
  });

  it("the deliverer's one cross-org read returns org ids only, of active webhooks", async () => {
    expect(await orgsWithActiveWebhooks(t.db)).toEqual([A, B].sort());
  });

  it("a deal cannot point at another org's company, even bypassing the services", async () => {
    await expect(
      a.put("deal", {
        id: "deal_crossref",
        title: "x",
        stage: "new",
        ball: "mine",
        companyId: seededB.company,
        waitingSince: T0,
        createdAt: T0,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
