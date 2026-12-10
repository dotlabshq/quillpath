import { describe, expect, it } from "vitest";
import { AdapterError } from "../adapter";
import { ORG_PERSONAL, ORG_TEAM } from "./seed";
import { createMockAdapter } from "./store";

// A Tuesday, so the Done pile has this week's sheets in it.
const NOW = new Date("2026-11-10T15:00:00Z");
const LATER = new Date("2026-11-12T15:00:00Z");

function setup() {
  let at = NOW;
  const adapter = createMockAdapter({ orgId: ORG_TEAM, now: () => at });
  return { adapter, advance: (to: Date) => (at = to) };
}

const HALDEN = "deal_haldenlegal";
const KESTREL = "deal_kestrellabs";

describe("mock adapter: ball", () => {
  it("moving the ball resets waitingSince and moves the sheet to the new pile", async () => {
    const { adapter, advance } = setup();
    const before = await adapter.getDeal(HALDEN);
    expect(before.ball).toBe("theirs");
    advance(LATER);
    await adapter.moveBall(HALDEN, "mine");
    const after = await adapter.getDeal(HALDEN);
    expect(after.ball).toBe("mine");
    expect(after.waitingSince).toBe(LATER.toISOString());
    const desk = await adapter.getDesk("mine");
    expect(desk.piles.mine[desk.piles.mine.length - 1]?.id).toBe(HALDEN); // newest wait is at the bottom
    expect(desk.piles.theirs.some((d) => d.id === HALDEN)).toBe(false);
  });

  it("piles are longest-waiting first", async () => {
    const { adapter } = setup();
    const { piles } = await adapter.getDesk("team");
    for (const pile of Object.values(piles)) {
      const times = pile.map((d) => d.waitingSince);
      expect(times).toEqual([...times].sort());
    }
  });
});

describe("mock adapter: field locks", () => {
  it("a human edit locks the field and a system update then skips it", async () => {
    const { adapter } = setup();
    const before = await adapter.getDeal(HALDEN);
    expect(before.fieldMeta.find((m) => m.field === "stage")?.locked).toBe(false);

    await adapter.updateDeal(HALDEN, { stage: "won" });
    const edited = await adapter.getDeal(HALDEN);
    expect(edited.fieldMeta.find((m) => m.field === "stage")).toMatchObject({
      source: "user",
      locked: true,
    });

    const { skipped } = await adapter.systemUpdate(HALDEN, { stage: "lost", nextStep: "Archive" });
    expect(skipped).toEqual(["stage"]);
    const after = await adapter.getDeal(HALDEN);
    expect(after.stage).toBe("won");
    expect(after.nextStep).toBe("Archive");
  });

  it("a system update locks nothing", async () => {
    const { adapter } = setup();
    await adapter.systemUpdate(HALDEN, { nextStep: "Call Jonas" });
    const deal = await adapter.getDeal(HALDEN);
    expect(deal.fieldMeta.find((m) => m.field === "nextStep")).toBeUndefined();
  });

  it("edits to the company and contact lock their fields too", async () => {
    const { adapter } = setup();
    await adapter.updateDeal(HALDEN, {
      company: { country: "Germany" },
      person: { phone: "+49 1" },
    });
    const deal = await adapter.getDeal(HALDEN);
    expect(deal.company?.country).toBe("Germany");
    expect(deal.person?.phone).toBe("+49 1");
    const locked = deal.fieldMeta.filter((m) => m.locked).map((m) => `${m.entityId}.${m.field}`);
    expect(locked).toEqual(
      expect.arrayContaining(["cmp_haldenlegal.country", "per_haldenlegal.phone"]),
    );
  });
});

describe("mock adapter: undo", () => {
  it("restores the previous state, including the lock and the waiting time", async () => {
    const { adapter, advance } = setup();
    const before = await adapter.getDeal(HALDEN);
    advance(LATER);
    const { commandId } = await adapter.moveBall(HALDEN, "done");
    await adapter.undo(commandId);
    const after = await adapter.getDeal(HALDEN);
    expect(after.ball).toBe(before.ball);
    expect(after.waitingSince).toBe(before.waitingSince);
    expect(after.lastContactAt).toBe(before.lastContactAt);
    expect(after.fieldMeta).toEqual(before.fieldMeta);
  });

  it("undoes a whole command and hides it from the timeline, keeping the audit trail", async () => {
    const { adapter } = setup();
    const { commandId } = await adapter.actOnSuggestion("sug_kestrellabs_stale_proposal", "reject");
    expect((await adapter.getDeal(KESTREL)).stage).toBe("lost");
    expect((await adapter.listSuggestions()).some((s) => s.dealId === KESTREL)).toBe(false);

    await adapter.undo(commandId);
    const deal = await adapter.getDeal(KESTREL);
    expect(deal.stage).toBe("proposal");
    expect(deal.ball).toBe("theirs");
    expect((await adapter.listSuggestions()).some((s) => s.dealId === KESTREL)).toBe(true);
    expect(deal.timeline.some((e) => e.kind === "event")).toBe(false);

    const log = adapter.events();
    expect(log.filter((e) => e.commandId === commandId).every((e) => e.undoneBy)).toBe(true);
    expect(log.some((e) => e.action === "undo")).toBe(true);
  });

  it("removes what a command created, and refuses to undo twice", async () => {
    const { adapter } = setup();
    const created = await adapter.createDeal({ title: "Wren Bakery", contactName: "Ola" });
    expect((await adapter.search("wren")).length).toBeGreaterThan(0);
    await adapter.undo(created.commandId);
    expect(await adapter.search("wren")).toEqual([]);
    await expect(adapter.undo(created.commandId)).rejects.toMatchObject({ code: "conflict" });
  });

  it("removes a note", async () => {
    const { adapter } = setup();
    const { commandId } = await adapter.addNote(HALDEN, "Called, left a message");
    const withNote = await adapter.getDeal(HALDEN);
    expect(withNote.timeline[0]).toMatchObject({ kind: "interaction" });
    await adapter.undo(commandId);
    const after = await adapter.getDeal(HALDEN);
    expect(after.timeline.some((e) => e.id === withNote.timeline[0]?.id)).toBe(false);
  });
});

describe("mock adapter: owner and ball are independent", () => {
  it("assigning keeps the ball and the waiting time", async () => {
    const { adapter, advance } = setup();
    const before = await adapter.getDeal(HALDEN);
    advance(LATER);
    await adapter.assignOwner(HALDEN, "usr_elif");
    const after = await adapter.getDeal(HALDEN);
    expect(after.ownerId).toBe("usr_elif");
    expect(after.ball).toBe(before.ball);
    expect(after.waitingSince).toBe(before.waitingSince);
  });

  it("moving the ball keeps the owner, and scope follows the owner", async () => {
    const { adapter } = setup();
    await adapter.moveBall(HALDEN, "mine");
    expect((await adapter.getDeal(HALDEN)).ownerId).toBe("usr_ada");
    await adapter.assignOwner(HALDEN, "usr_mert");
    const mine = await adapter.getDesk("mine");
    const team = await adapter.getDesk("team");
    expect(mine.piles.mine.some((d) => d.id === HALDEN)).toBe(false);
    expect(team.piles.mine.some((d) => d.id === HALDEN)).toBe(true);
  });

  it("rejects an owner who is not a teammate", async () => {
    const { adapter } = setup();
    await expect(adapter.assignOwner(HALDEN, "usr_nobody")).rejects.toBeInstanceOf(AdapterError);
  });
});

describe("mock adapter: list and suggestions", () => {
  it("pages with cursors and counts stages in scope", async () => {
    const { adapter } = setup();
    const first = await adapter.listDeals({ scope: "team", limit: 8 });
    expect(first.items).toHaveLength(8);
    expect(first.total).toBe(21);
    expect(first.stageCounts.all).toBe(21);
    expect(first.nextCursor).toBeDefined();
    const second = await adapter.listDeals({ scope: "team", limit: 8, cursor: first.nextCursor! });
    expect(second.offset).toBe(8);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    const proposals = await adapter.listDeals({ scope: "team", stage: "proposal" });
    expect(proposals.items.every((d) => d.stage === "proposal")).toBe(true);
  });

  it("sorts deals without a value last in both directions", async () => {
    const { adapter } = setup();
    for (const dir of ["asc", "desc"] as const) {
      const { items } = await adapter.listDeals({ scope: "team", sort: "value", dir, limit: 100 });
      const firstMissing = items.findIndex((d) => !d.value);
      expect(items.slice(firstMissing).every((d) => !d.value)).toBe(true);
    }
  });

  it("accepting a follow-up hands the ball to the client and keeps the edited draft", async () => {
    const { adapter } = setup();
    await adapter.moveBall(HALDEN, "mine");
    await adapter.actOnSuggestion("sug_haldenlegal_follow_up", "accept", {
      draft: "Hi Jonas, edited",
    });
    expect((await adapter.getDeal(HALDEN)).ball).toBe("theirs");
    expect(adapter.events().some((e) => e.action === "suggestion.accepted")).toBe(true);
  });

  it("a personal workspace has its own data and one member", async () => {
    const personal = createMockAdapter({ orgId: ORG_PERSONAL, now: () => NOW });
    expect(await personal.listTeammates()).toHaveLength(1);
    expect((await personal.listDeals({ scope: "team" })).total).toBe(3);
    expect(await personal.listSuggestions()).toEqual([]);
  });
});

describe("mock adapter: webhooks", () => {
  it("create (secret once), list, edit, off and on, ping, deliveries, delete", async () => {
    const { adapter } = setup();
    expect(await adapter.listWebhooks()).toEqual([]);
    const created = await adapter.createWebhook({ url: "https://hooks.example/q" });
    expect(created.secret).toMatch(/^whsec_/);
    expect(created.webhook).toMatchObject({ events: [], status: "active" });
    const id = created.webhook.id;
    const list = await adapter.listWebhooks();
    expect(list).toEqual([created.webhook]);
    expect(JSON.stringify(list)).not.toContain(created.secret);
    expect(JSON.stringify(adapter.events())).not.toContain(created.secret);

    const edited = await adapter.updateWebhook(id, {
      events: ["deal.*", "suggestion.*"],
      description: "CRM",
    });
    expect(edited.webhook).toMatchObject({
      events: ["deal.*", "suggestion.*"],
      description: "CRM",
    });
    expect(
      (await adapter.updateWebhook(id, { description: null })).webhook.description,
    ).toBeUndefined();
    await expect(adapter.undo(edited.commandId)).rejects.toMatchObject({ code: "conflict" });

    await adapter.updateWebhook(id, { enabled: false });
    expect((await adapter.listWebhooks())[0]).toMatchObject({
      status: "disabled",
      disabledReason: "manual",
    });
    await expect(adapter.pingWebhook(id)).rejects.toMatchObject({ code: "invalid" });
    await adapter.updateWebhook(id, { enabled: true });
    expect(await adapter.pingWebhook(id)).toMatchObject({ queued: true });
    expect(await adapter.listWebhookDeliveries(id)).toEqual([]);

    await adapter.deleteWebhook(id);
    expect(await adapter.listWebhooks()).toEqual([]);
    expect(adapter.events().at(-1)).toMatchObject({ action: "webhook.deleted" });
    await expect(adapter.deleteWebhook(id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses a bad URL on the url field, and anyone but an admin", async () => {
    const { adapter } = setup();
    await expect(adapter.createWebhook({ url: "not a url" })).rejects.toMatchObject({
      code: "invalid",
      issues: [expect.objectContaining({ path: "url" })],
    });
    const member = createMockAdapter({ orgId: ORG_TEAM, now: () => NOW, actorId: "usr_elif" });
    await expect(member.listWebhooks()).rejects.toMatchObject({ code: "forbidden" });
    await expect(member.createWebhook({ url: "https://x.example" })).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});
