import { describe, expect, it } from "vitest";
import { followFeed } from "./live-refresh";
import { ORG_TEAM } from "./data/mock/seed";
import { createMockAdapter } from "./data/mock/store";

describe("live refresh", () => {
  it("starts at the head, then reports only changes another tab or person made", async () => {
    const adapter = createMockAdapter({ orgId: ORG_TEAM });
    const own = new Set<string>();
    const feed = followFeed(adapter, (id) => own.has(id));
    expect(await feed.tick()).toBe(false); // seed history is not news
    expect(await feed.tick()).toBe(false);

    const mine = await adapter.createDeal({ title: "Mine" });
    own.add(mine.commandId);
    expect(await feed.tick()).toBe(false);

    await adapter.createDeal({ title: "Someone else's" });
    expect(await feed.tick()).toBe(true);
    expect(await feed.tick()).toBe(false);
  });

  it("pages through a burst larger than one page", async () => {
    let seq = 0;
    const events = (n: number) =>
      Array.from({ length: n }, () => ({ seq: ++seq, commandId: "cmd_other" }));
    const pages = [
      { events: [], next: 0, head: 0 },
      { events: events(500) },
      { events: events(3) },
    ];
    let calls = 0;
    const feed = followFeed(
      {
        changesSince: async () => {
          const p = pages[calls++]!;
          const next = p.events.length ? p.events[p.events.length - 1]!.seq : 0;
          return { head: seq, next, ...p } as never;
        },
      },
      () => false,
    );
    await feed.tick();
    expect(await feed.tick()).toBe(true);
    expect(calls).toBe(3);
  });
});
