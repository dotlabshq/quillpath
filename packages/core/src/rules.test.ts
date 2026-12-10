import { describe, expect, it } from "vitest";
import { dealPatchAction } from "./record-rules.js";
import { canSystemWrite, waitingDays } from "./types.js";

describe("domain rules", () => {
  it("system writes skip locked fields", () => {
    expect(canSystemWrite(undefined)).toBe(true);
    expect(
      canSystemWrite({ entityId: "deal_1", field: "stage", source: "user", locked: true }),
    ).toBe(false);
  });

  it("counts whole waiting days and never goes negative", () => {
    const now = new Date("2026-11-10T12:00:00Z");
    expect(waitingDays({ waitingSince: "2026-11-07T12:00:00Z" }, now)).toBe(3);
    expect(waitingDays({ waitingSince: "2026-11-11T12:00:00Z" }, now)).toBe(0);
  });

  it("names a deal edit by its one field, and a multi-field edit deal.updated", () => {
    expect(dealPatchAction({ stage: "won" })).toBe("deal.stage_changed");
    expect(dealPatchAction({ ball: "theirs" })).toBe("deal.ball_changed");
    expect(dealPatchAction({ ownerId: null })).toBe("deal.assigned");
    expect(dealPatchAction({ stage: "talking", nextStep: "Call", value: null })).toBe(
      "deal.updated",
    );
  });
});
