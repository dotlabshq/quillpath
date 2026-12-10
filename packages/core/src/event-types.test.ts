import { describe, expect, it } from "vitest";
import { EVENT_TYPES } from "./event-types.js";
import { createMemoryDatabase, memoryStore } from "./memory-store.js";
import { createServices, listDirectory } from "./services.js";
import type { DomainEvent, ServiceContext } from "./types.js";

const ada: ServiceContext = { orgId: "org_a", actor: { id: "usr_ada", type: "user" } };

describe("events after commit", () => {
  it("onCommit gets each command's events once it committed, and every type is listed", async () => {
    const db = createMemoryDatabase();
    const seen: DomainEvent[][] = [];
    const svc = createServices({
      open: (orgId) => memoryStore(db, orgId),
      directory: listDirectory(async () => [{ id: "usr_ada", name: "Ada", role: "admin" }]),
      onCommit: (events) => seen.push([...events]),
    });
    const created = await svc.createDeal(ada, { title: "Wren", companyName: "Wren Ltd" });
    await svc.moveBall(ada, { id: created.dealId!, ball: "theirs" });
    const note = await svc.addNote(ada, { id: created.dealId!, text: "hello" });
    await svc.undo(ada, { commandId: note.commandId });
    expect(seen).toHaveLength(4);
    expect(seen[0]!.every((e) => e.commandId === created.commandId)).toBe(true);
    expect(seen[3]!.some((e) => e.action === "undo")).toBe(true);
    const types = new Set<string>(EVENT_TYPES);
    for (const e of seen.flat()) expect(types.has(e.action), e.action).toBe(true);
    // A failed command reaches no listener.
    await expect(svc.moveBall(ada, { id: "deal_missing", ball: "mine" })).rejects.toThrow();
    expect(seen).toHaveLength(4);
  });
});
