import { describe, expect, it } from "vitest";
import {
  applyDealPatch,
  deskPile,
  filterSystemPatch,
  lockOnHumanEdit,
  startOfWeek,
} from "./deal-rules.js";
import type { Deal, FieldMeta } from "./types.js";

const now = new Date("2026-11-10T12:00:00Z"); // a Tuesday

const deal: Deal = {
  id: "deal_a",
  title: "Halden Legal",
  ownerId: "usr_ada",
  stage: "proposal",
  ball: "mine",
  waitingSince: "2026-11-04T09:00:00Z",
  createdAt: "2026-10-27T09:00:00Z",
};

describe("applyDealPatch", () => {
  it("resets waitingSince when the ball moves, and records a contact when it goes to the client", () => {
    const { deal: next, changed } = applyDealPatch(deal, { ball: "theirs" }, now);
    expect(changed).toEqual(["ball"]);
    expect(next.waitingSince).toBe(now.toISOString());
    expect(next.lastContactAt).toBe(now.toISOString());
  });

  it("does nothing when the ball is already there", () => {
    const { deal: next, changed } = applyDealPatch(deal, { ball: "mine" }, now);
    expect(changed).toEqual([]);
    expect(next.waitingSince).toBe(deal.waitingSince);
  });

  it("keeps owner and ball independent", () => {
    const { deal: next } = applyDealPatch(deal, { ownerId: "usr_elif" }, now);
    expect(next.ownerId).toBe("usr_elif");
    expect(next.ball).toBe("mine");
    expect(next.waitingSince).toBe(deal.waitingSince);
  });

  it("takes a lost deal off the desk and puts a reopened one in Mine", () => {
    const lost = applyDealPatch(deal, { stage: "lost" }, now).deal;
    expect(lost.ball).toBeNull();
    const reopened = applyDealPatch(lost, { stage: "talking" }, now).deal;
    expect(reopened.ball).toBe("mine");
  });

  it("clears an optional field with null", () => {
    const withStep = { ...deal, nextStep: "Call Jonas" };
    const { deal: next, changed } = applyDealPatch(withStep, { nextStep: null }, now);
    expect(changed).toEqual(["nextStep"]);
    expect("nextStep" in next).toBe(false);
  });
});

describe("field locks", () => {
  it("locks fields a person or the API changed, never for the system", () => {
    expect(lockOnHumanEdit("deal_a", ["stage"], "user")).toEqual([
      { entityId: "deal_a", field: "stage", source: "user", locked: true },
    ]);
    expect(lockOnHumanEdit("deal_a", ["stage"], "api_key")[0]?.source).toBe("api");
    expect(lockOnHumanEdit("deal_a", ["stage"], "system")).toEqual([]);
  });

  it("drops locked fields from a system patch", () => {
    const meta: FieldMeta = { entityId: "deal_a", field: "stage", source: "user", locked: true };
    const { allowed, skipped } = filterSystemPatch({ stage: "won", nextStep: "Kick-off" }, (f) =>
      f === "stage" ? meta : undefined,
    );
    expect(allowed).toEqual({ nextStep: "Kick-off" });
    expect(skipped).toEqual(["stage"]);
  });
});

describe("desk piles", () => {
  it("starts the week on Monday, UTC", () => {
    expect(startOfWeek(now).toISOString()).toBe("2026-11-09T00:00:00.000Z");
    expect(startOfWeek(new Date("2026-11-15T23:00:00Z")).toISOString()).toBe(
      "2026-11-09T00:00:00.000Z",
    );
  });

  it("empties Done every Monday and leaves lost or archived deals off the desk", () => {
    expect(deskPile({ ...deal, ball: "done", waitingSince: "2026-11-09T08:00:00Z" }, now)).toBe(
      "done",
    );
    expect(deskPile({ ...deal, ball: "done", waitingSince: "2026-11-06T08:00:00Z" }, now)).toBe(
      null,
    );
    expect(deskPile({ ...deal, ball: null }, now)).toBe(null);
    expect(deskPile({ ...deal, archivedAt: now.toISOString() }, now)).toBe(null);
  });
});
