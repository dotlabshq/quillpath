import { describe, expect, it } from "vitest";
import { catalogues, placeholders, translator, type MessageKey } from "./index";

describe("i18n catalogues", () => {
  it("Turkish has every English key with the same parameters", () => {
    for (const key of Object.keys(catalogues.en) as MessageKey[]) {
      expect(catalogues.tr[key], key).toBeTypeOf("string");
      expect(placeholders(catalogues.tr[key]), key).toEqual(placeholders(catalogues.en[key]));
    }
    expect(Object.keys(catalogues.tr).sort()).toEqual(Object.keys(catalogues.en).sort());
  });

  it("interpolates parameters", () => {
    expect(translator("en")("toast.stage", { deal: "Halden", stage: "Won" })).toBe("Halden: Won");
    expect(translator("tr")("pile.oldest", { n: 6 })).toBe("en eskisi 6 gün");
  });
});
