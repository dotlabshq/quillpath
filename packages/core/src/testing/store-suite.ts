// One behaviour suite for every OrgStore implementation. Core runs it on the
// in-memory store; packages/db runs it on SQLite, with and without FTS5. The
// services are the same in all of them, so a difference is a store bug.

import { describe, expect, it } from "vitest";
import { sortTuple, compareTuples } from "../list.js";
import { createServices, listDirectory, type Services } from "../services.js";
import { signWebhook } from "../webhooks.js";
import type { OrgStore, StoreOpener } from "../store.js";
import type { Deal, ServiceContext, Stage, Teammate } from "../types.js";
import type { DealSortKey, DealSummary } from "../views.js";

export interface StoreEnv {
  open: StoreOpener;
  cleanup?: () => Promise<void> | void;
}

export const ORG_A = "org_suite_a";
export const ORG_B = "org_suite_b";

export const TEAM: Record<string, Teammate[]> = {
  [ORG_A]: [
    { id: "usr_ada", name: "Ada", role: "admin" },
    { id: "usr_elif", name: "Elif", role: "member" },
  ],
  [ORG_B]: [{ id: "usr_bora", name: "Bora", role: "admin" }],
};

/** A Tuesday. */
export const T0 = new Date("2026-11-10T12:00:00.000Z");
const DAY = 86_400_000;

export function clock(start = T0) {
  let at = start.getTime();
  return {
    now: () => new Date(at),
    advance: (ms: number) => (at += ms),
  };
}

export function servicesFor(env: StoreEnv, now: () => Date): Services {
  return createServices({
    open: env.open,
    directory: listDirectory(async (orgId) => TEAM[orgId] ?? []),
    now,
  });
}

export const user = (orgId: string, id: string): ServiceContext => ({
  orgId,
  actor: { id, type: "user" },
});
export const system = (orgId: string): ServiceContext => ({
  orgId,
  actor: { id: "job_suite", type: "system" },
});
export const apiKey = (orgId: string): ServiceContext => ({
  orgId,
  actor: { id: "key_suite", type: "api_key" },
});

const STAGE_CYCLE: Stage[] = ["new", "talking", "proposal", "won", "lost"];
const TITLES = [
  "Árbol",
  "acme",
  "Zeta",
  "beta",
  "Çiçek",
  "delta",
  "Ilgaz",
  "ıspanak",
  "omega",
  "Echo",
];

/** Writes rows straight through the port (no events): a workspace's starting state. */
export async function seedDeals(
  store: OrgStore,
  prefix: string,
  count: number,
  at = T0,
): Promise<Deal[]> {
  const deals: Deal[] = [];
  for (let i = 0; i < count; i++) {
    const stage = STAGE_CYCLE[i % 5]!;
    const deal: Deal = {
      id: `deal_${prefix}${String(i).padStart(3, "0")}`,
      title: `${TITLES[i % TITLES.length]} ${Math.floor(i / TITLES.length)}`,
      stage,
      ball: stage === "lost" ? null : (["mine", "theirs", "done"] as const)[i % 3]!,
      ownerId: i % 4 === 0 ? undefined : TEAM[store.orgId]?.[i % 2]?.id,
      waitingSince: new Date(at.getTime() - (i % 7) * DAY).toISOString(),
      createdAt: new Date(at.getTime() - 30 * DAY).toISOString(),
    } as Deal;
    if (!deal.ownerId) delete deal.ownerId;
    if (i % 3 !== 0) deal.lastContactAt = new Date(at.getTime() - (i % 6) * DAY).toISOString();
    if (i % 4 !== 1) deal.value = { minor: ((i * 37) % 11) * 1000, currency: "USD" };
    if (i % 2 === 0)
      deal.nextStep = i % 4 === 0 ? `Call ${TITLES[(i + 3) % TITLES.length]}` : "send proposal";
    if (i % 5 === 0) {
      const company = {
        id: `cmp_${prefix}${i}`,
        name: `Company ${TITLES[(i + 1) % TITLES.length]}`,
      };
      await store.put("company", company);
      deal.companyId = company.id;
    }
    if (i % 5 === 1) {
      const person = {
        id: `per_${prefix}${i}`,
        name: `Person ${i}`,
        email: `p${i}@${prefix}.example`,
      };
      await store.put("person", person);
      deal.primaryPersonId = person.id;
    }
    await store.put("deal", deal);
    deals.push(deal);
  }
  return deals;
}

async function allPages(
  svc: Services,
  ctx: ServiceContext,
  sort: DealSortKey,
  dir: "asc" | "desc",
  limit: number,
) {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 100; guard++) {
    const page = await svc.listDeals(ctx, {
      scope: "team",
      sort,
      dir,
      limit,
      ...(cursor ? { cursor } : {}),
    });
    expect(page.offset).toBe(ids.length);
    ids.push(...page.items.map((d) => d.id));
    if (!page.nextCursor) return ids;
    cursor = page.nextCursor;
  }
  throw new Error("pagination did not end");
}

export function storeSuite(name: string, makeEnv: () => Promise<StoreEnv>): void {
  async function setup(count = 0) {
    const env = await makeEnv();
    const c = clock();
    const svc = servicesFor(env, c.now);
    const store = env.open(ORG_A);
    const deals = count ? await seedDeals(store, "a", count) : [];
    return { env, c, svc, store, deals, ada: user(ORG_A, "usr_ada") };
  }

  describe(`${name}: ball, owner and waiting time`, () => {
    it("a ball change resets waitingSince; assigning keeps ball and waiting time", async () => {
      const { svc, c, ada, env } = await setup();
      const { dealId } = await svc.createDeal(ada, { title: "Wren" });
      c.advance(2 * DAY);
      await svc.assignOwner(ada, { id: dealId!, ownerId: "usr_elif" });
      const assigned = await svc.getDeal(ada, { id: dealId! });
      expect(assigned.ownerId).toBe("usr_elif");
      expect(assigned.waitingSince).toBe(T0.toISOString());
      expect(assigned.ball).toBe("mine");
      c.advance(DAY);
      await svc.moveBall(ada, { id: dealId!, ball: "theirs" });
      const moved = await svc.getDeal(ada, { id: dealId! });
      expect(moved.waitingSince).toBe(c.now().toISOString());
      expect(moved.lastContactAt).toBe(c.now().toISOString());
      expect(moved.ownerId).toBe("usr_elif");
      await env.cleanup?.();
    });

    it("the desk groups by ball, longest waiting first, and the Done pile starts on Monday", async () => {
      const { svc, ada, env } = await setup(25);
      const desk = await svc.getDesk(ada, { scope: "team" });
      for (const pile of Object.values(desk.piles)) {
        const times = pile.map((d) => d.waitingSince);
        expect(times).toEqual([...times].sort());
      }
      const monday = new Date("2026-11-09T00:00:00.000Z").toISOString();
      expect(desk.piles.done.every((d) => d.waitingSince >= monday)).toBe(true);
      expect(desk.piles.mine.every((d) => d.ball === "mine")).toBe(true);
      const mine = await svc.getDesk(ada, { scope: "mine" });
      const all = [...mine.piles.mine, ...mine.piles.theirs, ...mine.piles.done];
      expect(all.length).toBeGreaterThan(0);
      expect(all.every((d) => d.ownerId === "usr_ada")).toBe(true);
      const ada2 = desk.teammates.find((t) => t.teammate.id === "usr_ada");
      expect(ada2?.mineCount).toBeGreaterThan(0);
      await env.cleanup?.();
    });
  });

  describe(`${name}: field locks`, () => {
    it("a person's edit locks the field; a system write then skips it and writes the rest", async () => {
      const { svc, ada, env } = await setup(3);
      const id = "deal_a000";
      await svc.updateDeal(ada, { id, stage: "won", company: { country: "TR" } });
      const locked = await svc.getDeal(ada, { id });
      expect(locked.fieldMeta.find((m) => m.entityId === id && m.field === "stage")).toMatchObject({
        source: "user",
        locked: true,
      });
      const r = await svc.updateDeal(system(ORG_A), {
        id,
        stage: "lost",
        nextStep: "Archive",
        company: { country: "DE", domain: "acme.example" },
      });
      expect(r.skipped).toEqual(["stage", "company.country"]);
      const after = await svc.getDeal(ada, { id });
      expect(after.stage).toBe("won");
      expect(after.nextStep).toBe("Archive");
      expect(after.company?.country).toBe("TR");
      expect(after.company?.domain).toBe("acme.example");
      expect(after.fieldMeta.some((m) => m.field === "nextStep")).toBe(false);
      await env.cleanup?.();
    });

    it("API and MCP writes lock with their own source; system writes with provenance record it unlocked", async () => {
      const { svc, ada, env } = await setup(2);
      await svc.updateDeal(apiKey(ORG_A), { id: "deal_a000", nextStep: "From the API" });
      await svc.updateDeal(
        { orgId: ORG_A, actor: { id: "mcp_x", type: "mcp" } },
        { id: "deal_a001", title: "By MCP" },
      );
      const up = await svc.upsertDeals(system(ORG_A), {
        items: [{ external: { system: "gmail", id: "t1" }, title: "From mail", nextStep: "Reply" }],
        provenance: {
          sourceRef: "gmail:msg_1",
          confidence: 0.8,
          reason: "The client asked for a reply.",
        },
      });
      const a = await svc.getDeal(ada, { id: "deal_a000" });
      const b = await svc.getDeal(ada, { id: "deal_a001" });
      const c = await svc.getDeal(ada, { id: up.items[0]!.id });
      expect(a.fieldMeta.find((m) => m.field === "nextStep")).toMatchObject({
        source: "api",
        locked: true,
      });
      expect(b.fieldMeta.find((m) => m.field === "title")).toMatchObject({
        source: "mcp",
        locked: true,
      });
      expect(c.fieldMeta.find((m) => m.field === "nextStep")).toMatchObject({
        source: "system",
        locked: false,
        confidence: 0.8,
        sourceRef: "gmail:msg_1",
      });
      await env.cleanup?.();
    });
  });

  describe(`${name}: undo`, () => {
    it("restores the previous state, including locks and the waiting time, and hides the command", async () => {
      const { svc, c, ada, env } = await setup(3);
      const id = "deal_a001";
      const before = await svc.getDeal(ada, { id });
      c.advance(DAY);
      const { commandId } = await svc.moveBall(ada, { id, ball: "done" });
      await svc.undo(ada, { commandId });
      const after = await svc.getDeal(ada, { id });
      expect(after.ball).toBe(before.ball);
      expect(after.waitingSince).toBe(before.waitingSince);
      expect(after.lastContactAt).toBe(before.lastContactAt);
      expect(after.fieldMeta).toEqual(before.fieldMeta);
      expect(after.timeline.filter((e) => e.kind === "event")).toEqual([]);
      const feed = await svc.eventsSince(ada, { since: 0 });
      const original = feed.events.filter((e) => e.commandId === commandId);
      expect(original.length).toBeGreaterThan(0);
      expect(original.every((e) => e.undoneBy)).toBe(true);
      expect(feed.events.some((e) => e.action === "undo")).toBe(true);
      await env.cleanup?.();
    });

    it("removes what a command created and refuses a second undo", async () => {
      const { svc, ada, env } = await setup();
      const created = await svc.createDeal(ada, {
        title: "Wren Bakery",
        companyName: "Wren Ltd",
        contactName: "Ola",
      });
      expect((await svc.search(ada, { q: "wren" })).length).toBeGreaterThan(0);
      await svc.undo(ada, { commandId: created.commandId });
      expect(await svc.search(ada, { q: "wren" })).toEqual([]);
      await expect(svc.getDeal(ada, { id: created.dealId! })).rejects.toMatchObject({
        code: "not_found",
      });
      await expect(svc.undo(ada, { commandId: created.commandId })).rejects.toMatchObject({
        code: "conflict",
      });
      await env.cleanup?.();
    });

    it("a message handed in is logged as mail:<caller>, and only that caller (or an admin) undoes it", async () => {
      const { svc, ada, env } = await setup();
      const elif = user(ORG_A, "usr_elif");
      const r = await svc.ingestMessage(elif, {
        messageId: "m1@example.com",
        from: { email: "client@example.com", name: "Client" },
        to: [{ email: "x@example.com" }],
        subject: "Hello",
        date: T0.toISOString(),
      });
      const feed = await svc.eventsSince(ada, { since: 0 });
      const mine = feed.events.filter((e) => e.commandId === r.commandId);
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((e) => e.actorId === "mail:usr_elif" && e.actorType === "system")).toBe(
        true,
      );
      await expect(svc.undo(ada, { commandId: r.commandId! })).rejects.toMatchObject({
        code: "forbidden",
      });
      await svc.undo(elif, { commandId: r.commandId! });
      await env.cleanup?.();
    });

    it("refuses to remove a record later commands depend on", async () => {
      const { svc, ada, env } = await setup();
      const created = await svc.createDeal(ada, { title: "Wren" });
      await svc.addNote(ada, { id: created.dealId!, text: "Called" });
      await expect(svc.undo(ada, { commandId: created.commandId })).rejects.toMatchObject({
        code: "conflict",
      });
      expect((await svc.getDeal(ada, { id: created.dealId! })).title).toBe("Wren");
      await env.cleanup?.();
    });

    it("a failed command writes nothing", async () => {
      const { svc, ada, env } = await setup(1);
      const before = await svc.eventsSince(ada, { since: 0 });
      await expect(
        svc.upsertDeals(ada, {
          items: [
            { external: { system: "crm", id: "1" }, title: "Good" },
            {
              external: { system: "crm", id: "2" },
              title: "Bad",
              company: { external: { system: "crm", id: "nope" } },
            },
          ],
        }),
      ).rejects.toMatchObject({ code: "invalid" });
      expect((await svc.eventsSince(ada, { since: 0 })).events).toEqual(before.events);
      expect((await svc.listDeals(ada, { scope: "team", limit: 100 })).total).toBe(1);
      await env.cleanup?.();
    });
  });

  describe(`${name}: idempotency`, () => {
    it("a replay returns the first result and writes nothing; another request with the key conflicts", async () => {
      const { svc, ada, env } = await setup();
      const key = { idempotencyKey: "req-1" };
      const first = await svc.createDeal(ada, { title: "Once" }, key);
      const feed = await svc.eventsSince(ada, { since: 0 });
      const again = await svc.createDeal(ada, { title: "Once" }, key);
      expect(again).toEqual(first);
      expect((await svc.eventsSince(ada, { since: 0 })).events).toEqual(feed.events);
      expect((await svc.listDeals(ada, { scope: "team" })).total).toBe(1);
      await expect(svc.createDeal(ada, { title: "Twice" }, key)).rejects.toMatchObject({
        code: "conflict",
      });
      // Keys are per org.
      const bora = user(ORG_B, "usr_bora");
      const other = await svc.createDeal(bora, { title: "Once" }, key);
      expect(other.dealId).not.toBe(first.dealId);
      await env.cleanup?.();
    });
  });

  describe(`${name}: list`, () => {
    const SORTS: DealSortKey[] = ["stage", "title", "value", "nextStep", "lastContact"];

    it("pages every sort in both directions in core's order, without gaps or repeats", async () => {
      const { svc, ada, env } = await setup(23);
      const all = (await svc.listDeals(ada, { scope: "team", limit: 100 })).items;
      expect(all).toHaveLength(23 - 0);
      for (const sort of SORTS) {
        for (const dir of ["asc", "desc"] as const) {
          const ids = await allPages(svc, ada, sort, dir, 5);
          const sign = dir === "asc" ? 1 : -1;
          const expected = [...all]
            .sort(
              (a: DealSummary, b: DealSummary) =>
                sign * compareTuples(sortTuple(a, sort, dir), sortTuple(b, sort, dir)),
            )
            .map((d) => d.id);
          expect(ids, `${sort} ${dir}`).toEqual(expected);
        }
      }
      await env.cleanup?.();
    });

    it("keeps pages stable when rows are added before the cursor, and goes back with prevCursor", async () => {
      const { svc, ada, env, store } = await setup(20);
      const first = await svc.listDeals(ada, { scope: "team", sort: "title", limit: 6 });
      const second = await svc.listDeals(ada, {
        scope: "team",
        sort: "title",
        limit: 6,
        cursor: first.nextCursor!,
      });
      // New deals that sort first.
      await store.put("deal", {
        id: "deal_a900",
        title: "aaa new",
        stage: "new",
        ball: "mine",
        waitingSince: T0.toISOString(),
        createdAt: T0.toISOString(),
      });
      await store.put("deal", {
        id: "deal_a901",
        title: "aab new",
        stage: "new",
        ball: "mine",
        waitingSince: T0.toISOString(),
        createdAt: T0.toISOString(),
      });
      const third = await svc.listDeals(ada, {
        scope: "team",
        sort: "title",
        limit: 6,
        cursor: second.nextCursor!,
      });
      const seen = [...first.items, ...second.items].map((d) => d.id);
      expect(third.items.some((d) => seen.includes(d.id))).toBe(false);
      expect(third.offset).toBe(14);
      const back = await svc.listDeals(ada, {
        scope: "team",
        sort: "title",
        limit: 6,
        cursor: third.prevCursor!,
      });
      expect(back.items.map((d) => d.id)).toEqual(second.items.map((d) => d.id));
      expect(back.offset).toBe(8);
      await expect(
        svc.listDeals(ada, { scope: "team", sort: "value", limit: 6, cursor: second.nextCursor! }),
      ).rejects.toMatchObject({ code: "invalid" });
      await env.cleanup?.();
    });

    it("filters by stage and text and counts stages in scope before filtering", async () => {
      const { svc, ada, env } = await setup(20);
      const proposals = await svc.listDeals(ada, { scope: "team", stage: "proposal", limit: 100 });
      expect(proposals.items.length).toBe(4);
      expect(proposals.items.every((d) => d.stage === "proposal")).toBe(true);
      expect(proposals.stageCounts).toMatchObject({ all: 20, new: 4, proposal: 4, lost: 4 });
      const text = await svc.listDeals(ada, { scope: "team", q: "ISPANAK", limit: 100 });
      // Title or next step ("Call ıspanak"); dotless ı folds to i.
      expect(text.items.map((d) => d.title).sort()).toEqual(["Çiçek 0", "ıspanak 0", "ıspanak 1"]);
      const byCompany = await svc.listDeals(ada, { scope: "team", q: "company", limit: 100 });
      expect(byCompany.items.every((d) => d.companyName?.startsWith("Company"))).toBe(true);
      expect(byCompany.total).toBe(4);
      const mine = await svc.listDeals(ada, { scope: "mine", limit: 100 });
      expect(mine.items.every((d) => d.ownerId === "usr_ada")).toBe(true);
      expect(mine.stageCounts.all).toBe(mine.total);
      await env.cleanup?.();
    });
  });

  describe(`${name}: search`, () => {
    it("finds deals by title prefix, company and contact, and people by name or email", async () => {
      const { svc, ada, env } = await setup(12);
      const byTitle = await svc.search(ada, { q: "omeg" });
      expect(byTitle.map((h) => h.label)).toEqual(["omega 0"]);
      const byCompany = await svc.search(ada, { q: "company" });
      expect(
        byCompany
          .filter((h) => h.kind === "deal")
          .map((h) => h.dealId)
          .sort(),
      ).toEqual(["deal_a000", "deal_a005", "deal_a010"]);
      const byEmail = await svc.search(ada, { q: "p11" });
      expect(byEmail).toEqual([
        {
          kind: "person",
          dealId: "deal_a011",
          label: "Person 11",
          sub: "acme 1",
          stage: "talking",
        },
      ]);
      const turkish = await svc.search(ada, { q: "Ispanak" });
      expect(turkish.map((h) => h.label)).toEqual(["ıspanak 0"]);
      await env.cleanup?.();
    });
  });

  describe(`${name}: batch upsert by external id`, () => {
    it("creates once, then updates by the same external id, linking records by reference", async () => {
      const { svc, ada, env } = await setup();
      const sys = system(ORG_A);
      const companies = await svc.upsertCompanies(sys, {
        items: [
          { external: { system: "hubspot", id: "c1" }, name: "Acme", domain: "acme.example" },
          { external: { system: "hubspot", id: "c2" }, name: "Globex" },
        ],
      });
      expect(companies.items.map((i) => i.created)).toEqual([true, true]);
      const people = await svc.upsertPeople(sys, {
        items: [
          {
            external: { system: "hubspot", id: "p1" },
            name: "Laura",
            email: "laura@acme.example",
            company: { external: { system: "hubspot", id: "c1" } },
          },
        ],
      });
      const deals = await svc.upsertDeals(sys, {
        items: [
          {
            external: { system: "hubspot", id: "d1" },
            title: "Website",
            stage: "talking",
            company: { external: { system: "hubspot", id: "c1" } },
            person: { id: people.items[0]!.id },
          },
        ],
      });
      const dealId = deals.items[0]!.id;
      let deal = await svc.getDeal(ada, { id: dealId });
      expect(deal).toMatchObject({
        title: "Website",
        stage: "talking",
        companyName: "Acme",
        contactName: "Laura",
      });
      expect(deal.person?.companyId).toBe(companies.items[0]!.id);

      // A person locks the title; the next sync updates the rest and skips it.
      await svc.updateDeal(ada, { id: dealId, title: "Website rebuild" });
      const again = await svc.upsertDeals(sys, {
        items: [
          {
            external: { system: "hubspot", id: "d1" },
            title: "Website v2",
            stage: "proposal",
            company: { external: { system: "hubspot", id: "c2" } },
          },
        ],
      });
      expect(again.items[0]).toMatchObject({ id: dealId, created: false, skipped: ["title"] });
      deal = await svc.getDeal(ada, { id: dealId });
      expect(deal).toMatchObject({
        title: "Website rebuild",
        stage: "proposal",
        companyName: "Globex",
      });

      const replay = await svc.upsertCompanies(sys, {
        items: [{ external: { system: "hubspot", id: "c1" }, name: "Acme Inc" }],
      });
      expect(replay.items[0]).toMatchObject({ id: companies.items[0]!.id, created: false });
      expect((await svc.listDeals(ada, { scope: "team" })).total).toBe(1);
      // Same external id in another system is another record.
      const other = await svc.upsertCompanies(sys, {
        items: [{ external: { system: "pipedrive", id: "c1" }, name: "Acme" }],
      });
      expect(other.items[0]!.id).not.toBe(companies.items[0]!.id);
      await expect(
        svc.upsertDeals(sys, {
          items: [{ external: { system: "hubspot", id: "d2" }, stage: "new" }],
        }),
      ).rejects.toMatchObject({ code: "invalid" });
      await env.cleanup?.();
    });
  });

  describe(`${name}: change feed`, () => {
    it("pages events by a gapless per-org sequence", async () => {
      const { svc, ada, env } = await setup(2);
      const bora = user(ORG_B, "usr_bora");
      await svc.createDeal(ada, { title: "One", companyName: "C" });
      await svc.createDeal(bora, { title: "Other org" });
      await svc.moveBall(ada, { id: "deal_a001", ball: "done" });
      const page1 = await svc.eventsSince(ada, { since: 0, limit: 3 });
      const page2 = await svc.eventsSince(ada, { since: page1.next, limit: 100 });
      const seqs = [...page1.events, ...page2.events].map((e) => e.seq);
      expect(seqs).toEqual(seqs.map((_, i) => i + 1));
      const empty = await svc.eventsSince(ada, { since: page2.next });
      expect(empty).toEqual({ events: [], next: page2.next, head: page2.next });
      expect(page1.head).toBe(page2.next);
      expect((await svc.eventsSince(bora, { since: 0, limit: 1 })).head).toBeGreaterThan(0);
      const b = await svc.eventsSince(bora, { since: 0 });
      expect(b.events.map((e) => e.seq)).toEqual(b.events.map((_, i) => i + 1));
      expect(b.events.every((e) => e.actorId === "usr_bora")).toBe(true);
      await env.cleanup?.();
    });
  });

  describe(`${name}: records, lookup and raised suggestions`, () => {
    it("reads companies and people with meta and external ids, and looks records up by external id", async () => {
      const { svc, ada, env } = await setup();
      const key = apiKey(ORG_A);
      const c = await svc.upsertCompanies(key, {
        items: [{ external: { system: "hubspot", id: "c1" }, name: "Acme" }],
      });
      const p = await svc.upsertPeople(key, {
        items: [{ external: { system: "hubspot", id: "p1" }, name: "Laura" }],
      });
      const d = await svc.upsertDeals(key, {
        items: [{ external: { system: "hubspot", id: "d1" }, title: "Site" }],
      });
      const company = await svc.getCompany(ada, { id: c.items[0]!.id });
      expect(company).toMatchObject({
        name: "Acme",
        externalIds: [{ system: "hubspot", externalId: "c1" }],
      });
      expect(company.fieldMeta).toContainEqual(
        expect.objectContaining({ field: "name", source: "api", locked: true }),
      );
      expect((await svc.getPerson(ada, { id: p.items[0]!.id })).name).toBe("Laura");
      await expect(svc.getPerson(ada, { id: "per_missing" })).rejects.toMatchObject({
        code: "not_found",
      });
      const found = await svc.lookupExternal(ada, {
        entityType: "deal",
        system: "hubspot",
        externalId: "d1",
      });
      expect(found).toMatchObject({
        entityType: "deal",
        id: d.items[0]!.id,
        record: { title: "Site" },
      });
      // External ids are per entity type: c1 names a company, not a person.
      await expect(
        svc.lookupExternal(ada, { entityType: "person", system: "hubspot", externalId: "c1" }),
      ).rejects.toMatchObject({ code: "not_found" });
      await env.cleanup?.();
    });

    it("an agent raises a suggestion for the owner; it changes no deal until a person acts", async () => {
      const { svc, ada, env } = await setup();
      const { dealId } = await svc.createDeal(ada, { title: "Wren" });
      const before = await svc.getDeal(ada, { id: dealId! });
      const mcp: ServiceContext = { orgId: ORG_A, actor: { id: "key_agent", type: "mcp" } };
      const raised = await svc.raiseSuggestion(mcp, {
        type: "follow_up",
        dealId,
        summary: "Nudge Wren about the proposal",
        draft: "Hi, any news?",
        evidence: [{ label: "Last mail 9 days ago", sourceRef: "gmail:msg_1" }],
        confidence: 0.9,
      });
      expect(raised.suggestionId).toMatch(/^sug_/);
      const after = await svc.getDeal(ada, { id: dealId! });
      expect(after.ball).toBe(before.ball);
      const today = await svc.listSuggestions(ada);
      expect(today).toEqual([
        expect.objectContaining({
          id: raised.suggestionId,
          userId: "usr_ada",
          status: "open",
          dealTitle: "Wren",
        }),
      ]);
      const accepted = await svc.actOnSuggestion(ada, { id: raised.suggestionId, verb: "accept" });
      expect((await svc.getDeal(ada, { id: dealId! })).ball).toBe("theirs");
      // Undo of the raise removes the suggestion.
      const q = await svc.raiseSuggestion(mcp, {
        type: "question",
        userId: "usr_elif",
        summary: "Is Globex a client?",
        confidence: 0.8,
      });
      expect((await svc.listSuggestions(user(ORG_A, "usr_elif"))).map((s) => s.id)).toEqual([
        q.suggestionId,
      ]);
      // An agent lists the ones it raised and are still open.
      expect((await svc.listSuggestions(mcp)).map((s) => s.id)).toEqual([q.suggestionId]);
      // Another actor's command: a person without undoAny cannot take it back, an admin can
      // (security review M2); an agent never undoes a person's command.
      await expect(svc.undo(ada, { commandId: q.commandId })).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(
        svc.undo({ ...mcp, undoAny: true }, { commandId: accepted.commandId }),
      ).rejects.toMatchObject({ code: "forbidden" });
      await svc.undo({ ...ada, undoAny: true }, { commandId: q.commandId });
      expect(await svc.listSuggestions(user(ORG_A, "usr_elif"))).toEqual([]);
      await expect(
        svc.raiseSuggestion(mcp, { type: "follow_up", summary: "x", draft: "y", confidence: 1 }),
      ).rejects.toMatchObject({
        code: "invalid",
        issues: [expect.objectContaining({ path: "dealId" })],
      });
      await expect(
        svc.raiseSuggestion(mcp, { type: "question", summary: "x", confidence: 1 }),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        svc.raiseSuggestion(mcp, {
          type: "question",
          userId: "usr_bora",
          summary: "x",
          confidence: 1,
        }),
      ).rejects.toMatchObject({ code: "invalid" });
      await env.cleanup?.();
    });

    it("lists a deal's interactions newest first", async () => {
      const { svc, ada, c, env } = await setup();
      const { dealId } = await svc.createDeal(ada, { title: "Wren" });
      await svc.addNote(ada, { id: dealId!, text: "first" });
      c.advance(1000);
      const second = await svc.addNote(ada, { id: dealId!, text: "second" });
      const list = await svc.listInteractions(ada, { id: dealId! });
      expect(list.map((i) => i.summary)).toEqual(["second", "first"]);
      // Undoing a note says which deal it was on.
      expect(await svc.undo(ada, { commandId: second.commandId })).toMatchObject({ dealId });
      await expect(svc.listInteractions(ada, { id: "deal_missing" })).rejects.toMatchObject({
        code: "not_found",
      });
      await env.cleanup?.();
    });
  });

  describe(`${name}: a directory that can only check one user (decision 59)`, () => {
    it("assigns, creates and raises for members, refuses others, and lists only referenced members", async () => {
      const env = await makeEnv();
      const asked: string[] = [];
      const svc = createServices({
        open: env.open,
        directory: {
          list: async () => null,
          member: async (orgId, userId) => {
            asked.push(userId);
            return TEAM[orgId]?.find((t) => t.id === userId) ?? null;
          },
        },
        now: clock().now,
      });
      const key = apiKey(ORG_A);
      expect(await svc.listTeammates(key)).toEqual([]);
      const { dealId } = await svc.createDeal(key, { title: "Agent deal", ownerId: "usr_elif" });
      await expect(svc.createDeal(key, { title: "x", ownerId: "usr_bora" })).rejects.toMatchObject({
        code: "invalid",
      });
      await svc.assignOwner(key, { id: dealId, ownerId: "usr_ada" });
      await expect(
        svc.assignOwner(key, { id: dealId, ownerId: "usr_nobody" }),
      ).rejects.toMatchObject({ code: "invalid" });
      await svc.createDeal(key, { title: "Second", ownerId: "usr_elif" });
      const raised = await svc.raiseSuggestion(key, {
        type: "question",
        userId: "usr_elif",
        summary: "Still alive?",
        confidence: 0.8,
      });
      expect(raised.suggestionId).toMatch(/^sug_/);
      await expect(
        svc.raiseSuggestion(key, {
          type: "question",
          userId: "usr_bora",
          summary: "?",
          confidence: 0.8,
        }),
      ).rejects.toMatchObject({ code: "invalid" });
      // Owners of live deals that are still members, sorted by name.
      expect((await svc.listTeammates(key)).map((t) => t.id)).toEqual(["usr_ada", "usr_elif"]);
      expect((await svc.getDesk(key, {})).teammates.map((t) => t.teammate.id)).toEqual([
        "usr_ada",
        "usr_elif",
      ]);
      expect(await svc.getTeammate(key, "usr_bora")).toBeNull();
      expect(asked).toContain("usr_nobody");
      await env.cleanup?.();
    });
  });

  describe(`${name}: webhooks`, () => {
    type Sent = { url: string; headers: Record<string, string>; body: string };
    function hooked(env: StoreEnv, reply: (n: number) => number | Error, policy = {}) {
      const c = clock();
      const sent: Sent[] = [];
      const svc = createServices({
        open: env.open,
        directory: listDirectory(async (orgId) => TEAM[orgId] ?? []),
        now: c.now,
        webhooks: {
          send: {
            send: async (req) => {
              sent.push(req);
              const r = reply(sent.length);
              if (r instanceof Error) throw r;
              return { status: r };
            },
          },
          policy,
        },
      });
      return { svc, sent, c, sys: system(ORG_A), ada: user(ORG_A, "usr_ada") };
    }

    it("creates with a secret shown once, logs without it, edits, deletes, never undoes", async () => {
      const env = await makeEnv();
      const { svc, ada } = hooked(env, () => 200);
      const r = await svc.createWebhook(ada, {
        url: "https://hooks.example/q",
        events: ["deal.*", "deal.*"],
        description: "CRM sync",
      });
      expect(r.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
      expect(r.webhook).toMatchObject({ events: ["deal.*"], status: "active", failureCount: 0 });
      const listed = await svc.listWebhooks(ada);
      expect(listed).toEqual([r.webhook]);
      const log = JSON.stringify(await svc.eventsSince(ada, { since: 0 }));
      expect(log).toContain("webhook.created");
      expect(log).not.toContain(r.secret);
      expect(JSON.stringify(listed)).not.toContain("secret");
      const off = await svc.updateWebhook(ada, { id: r.webhook.id, enabled: false });
      expect(off.webhook).toMatchObject({ status: "disabled", disabledReason: "manual" });
      await expect(svc.undo(ada, { commandId: off.commandId })).rejects.toMatchObject({
        code: "conflict",
      });
      await svc.updateWebhook(ada, { id: r.webhook.id, enabled: true, description: null });
      expect((await svc.listWebhooks(ada))[0]).not.toHaveProperty("description");
      await svc.deleteWebhook(ada, { id: r.webhook.id });
      expect(await svc.listWebhooks(ada)).toEqual([]);
      await expect(svc.createWebhook(ada, { url: "ftp://x.example" })).rejects.toMatchObject({
        code: "invalid",
      });
      await expect(
        svc.createWebhook(ada, { url: "https://x.example", events: ["DROP TABLE"] }),
      ).rejects.toMatchObject({ code: "invalid" });
      await env.cleanup?.();
    });

    it("delivers matching events from creation on, signed, as the feed returns them", async () => {
      const env = await makeEnv();
      const { svc, sent, sys, ada } = hooked(env, () => 204);
      await svc.createDeal(ada, { title: "Before the hook" });
      const { webhook, secret } = await svc.createWebhook(ada, {
        url: "https://hooks.example/q",
        events: ["deal.created"],
      });
      const { dealId } = await svc.createDeal(ada, { title: "After" });
      const run = await svc.runWebhooks(sys);
      expect(run).toEqual({ scheduled: 1, delivered: 1, failed: 0, disabled: [] });
      expect(sent).toHaveLength(1);
      const req = sent[0]!;
      const feed = await svc.eventsSince(ada, { since: 0 });
      const created = feed.events.find((e) => e.action === "deal.created" && e.entityId === dealId);
      expect(JSON.parse(req.body)).toEqual({
        type: "event",
        webhookId: webhook.id,
        orgId: ORG_A,
        event: JSON.parse(JSON.stringify(created)),
      });
      const t = Number(req.headers["Quillpath-Timestamp"]);
      expect(t).toBe(Math.floor(T0.getTime() / 1000));
      expect(req.headers["Quillpath-Signature"]).toBe(
        `t=${t},v1=${await signWebhook(secret, t, req.body)}`,
      );
      expect(req.headers).toMatchObject({
        "Quillpath-Event": "deal.created",
        "Quillpath-Event-Id": created!.id,
      });
      expect(await svc.runWebhooks(sys)).toMatchObject({ scheduled: 0, delivered: 0 });
      const log = await svc.listWebhookDeliveries(ada, { id: webhook.id });
      expect(log).toEqual([
        expect.objectContaining({
          status: "ok",
          httpStatus: 204,
          attempt: 1,
          action: "deal.created",
        }),
      ]);
      await env.cleanup?.();
    });

    it("retries with backoff, keeps the delivery id, and resets failures on success", async () => {
      const env = await makeEnv();
      const { svc, sent, sys, ada, c } = hooked(env, (n) =>
        n === 1 ? new Error("connect ECONNREFUSED") : 200,
      );
      const { webhook } = await svc.createWebhook(ada, { url: "https://hooks.example/q" });
      await svc.createDeal(ada, { title: "Retry me" });
      // Every event of the command matches (no filter): the deal and its title lock.
      const first = await svc.runWebhooks(sys, { limit: 1 });
      expect(first).toMatchObject({ failed: 1, delivered: 0 });
      expect((await svc.listWebhooks(ada))[0]).toMatchObject({
        failureCount: 1,
        lastStatus: "failed",
      });
      c.advance(29_000);
      await svc.runWebhooks(sys, { limit: 1 });
      // The other event is due now; the failed one waits for its 30 s backoff.
      expect(sent).toHaveLength(2);
      expect(sent[1]!.headers["Quillpath-Delivery"]).not.toBe(
        sent[0]!.headers["Quillpath-Delivery"],
      );
      c.advance(2_000);
      await svc.runWebhooks(sys);
      const retried = sent.filter(
        (r) => r.headers["Quillpath-Delivery"] === sent[0]!.headers["Quillpath-Delivery"],
      );
      expect(retried).toHaveLength(2);
      expect((await svc.listWebhooks(ada))[0]).toMatchObject({ failureCount: 0, lastStatus: "ok" });
      const log = await svc.listWebhookDeliveries(ada, { id: webhook.id });
      expect(log.map((d) => d.status).sort()).toEqual(["failed", "ok", "ok"]);
      const failed = log.find((d) => d.status === "failed")!;
      expect(failed).toMatchObject({ attempt: 1, error: "connect ECONNREFUSED" });
      expect(failed).not.toHaveProperty("httpStatus");
      expect(log.find((d) => d.attempt === 2)).toMatchObject({ status: "ok", httpStatus: 200 });
      await env.cleanup?.();
    });

    it("disables a webhook after repeated failure and logs it as the system", async () => {
      const env = await makeEnv();
      const { svc, sys, ada } = hooked(env, () => 503, { disableAfter: 3, backoffMs: [0] });
      const { webhook } = await svc.createWebhook(ada, { url: "https://hooks.example/q" });
      await svc.createDeal(ada, { title: "Fails" });
      const run1 = await svc.runWebhooks(sys);
      const run2 = await svc.runWebhooks(sys);
      expect([...run1.disabled, ...run2.disabled]).toEqual([webhook.id]);
      expect((await svc.listWebhooks(ada))[0]).toMatchObject({
        status: "disabled",
        disabledReason: "failures",
        failureCount: 3,
      });
      const feed = await svc.eventsSince(ada, { since: 0 });
      expect(feed.events.at(-1)).toMatchObject({
        action: "webhook.disabled",
        actorType: "system",
        entityId: webhook.id,
      });
      // Disabled: nothing more is scheduled or sent; turning it on starts from now.
      expect(await svc.runWebhooks(sys)).toMatchObject({ scheduled: 0, delivered: 0, failed: 0 });
      const on = await svc.updateWebhook(ada, { id: webhook.id, enabled: true });
      expect(on.webhook).toMatchObject({ status: "active", failureCount: 0 });
      await env.cleanup?.();
    });

    it("pings an active webhook and refuses to ping a disabled one", async () => {
      const env = await makeEnv();
      const { svc, sent, sys, ada } = hooked(env, () => 200);
      const { webhook } = await svc.createWebhook(ada, { url: "https://hooks.example/q" });
      await svc.pingWebhook(ada, { id: webhook.id });
      await svc.runWebhooks(sys);
      expect(JSON.parse(sent[0]!.body)).toMatchObject({ type: "ping", webhookId: webhook.id });
      expect(sent[0]!.headers["Quillpath-Event"]).toBe("ping");
      await svc.updateWebhook(ada, { id: webhook.id, enabled: false });
      await expect(svc.pingWebhook(ada, { id: webhook.id })).rejects.toMatchObject({
        code: "invalid",
      });
      await env.cleanup?.();
    });

    it("job claims can be limited to types", async () => {
      const env = await makeEnv();
      const store = env.open(ORG_A);
      await store.jobs.enqueue({ type: "sync", runAt: T0.toISOString() });
      expect(await store.jobs.claim("w", 1000, T0, ["webhook.deliver"])).toBeUndefined();
      expect(await store.jobs.claim("w", 1000, T0, ["sync"])).toMatchObject({
        type: "sync",
        attempts: 1,
        status: "running",
      });
      await env.cleanup?.();
    });
  });

  describe(`${name}: validation`, () => {
    it("rejects bad input and bad context with field paths", async () => {
      const { svc, ada, env } = await setup(1);
      await expect(svc.moveBall(ada, { id: "deal_a000", ball: "nobody" })).rejects.toMatchObject({
        code: "invalid",
        issues: [expect.objectContaining({ path: "ball" })],
      });
      await expect(svc.getDeal(ada, { id: "cmp_x" })).rejects.toMatchObject({ code: "invalid" });
      await expect(
        svc.assignOwner(ada, { id: "deal_a000", ownerId: "usr_bora" }),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        svc.getDesk({ orgId: "", actor: { id: "x", type: "user" } }, { scope: "team" }),
      ).rejects.toMatchObject({ code: "invalid" });
      await env.cleanup?.();
    });
  });
}
