import { describe, expect, it } from "vitest";
import { ID_PREFIXES, idKind, isId, newId, type IdKind } from "./ids.js";

const kinds = Object.keys(ID_PREFIXES) as IdKind[];

describe("ids", () => {
  it.each(kinds)("newId(%s) carries its prefix and round-trips", (kind) => {
    const id = newId(kind);
    expect(id.startsWith(ID_PREFIXES[kind])).toBe(true);
    expect(idKind(id)).toBe(kind);
    expect(isId(kind, id)).toBe(true);
  });

  it("generates unique ids", () => {
    expect(new Set(Array.from({ length: 100 }, () => newId("deal"))).size).toBe(100);
  });

  it("rejects unknown prefixes and empty bodies", () => {
    expect(idKind("xyz_123")).toBeNull();
    expect(idKind("deal_")).toBeNull();
    expect(idKind("deal")).toBeNull();
  });

  it("does not confuse kinds", () => {
    expect(isId("company", newId("person"))).toBe(false);
  });
});
