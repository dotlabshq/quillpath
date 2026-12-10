import { describe, expect, it } from "vitest";
import { changesOf, customerOf, linkOf } from "./customers";

const SNAKE = {
  id: "c1",
  short_id: "abc",
  external_id: "hs-1",
  kind: "company",
  roles: ["customer"],
  name: "Northwind",
  website: "https://northwind.test",
  locked_fields: ["name", "tax_id"],
  email: null,
  phone: null,
  tax_id: "123",
  currency: null,
  address: { line1: "Main St", postal_code: "34000" },
  metadata: {},
  created_at: 1,
  updated_at: 2,
};

describe("customers-service answers", () => {
  it("reads the snake_case wire (0.6.0) and the camelCase one (0.5.0) alike", () => {
    const c = customerOf(SNAKE);
    expect(c).toMatchObject({
      shortId: "abc",
      externalId: "hs-1",
      taxId: "123",
      lockedFields: ["name", "taxId"],
      address: { line1: "Main St", postalCode: "34000" },
      createdAt: 1,
    });
    const camel = customerOf({
      ...SNAKE,
      short_id: undefined,
      shortId: "abc",
      locked_fields: undefined,
      lockedFields: ["name", "taxId"],
      tax_id: undefined,
      taxId: "123",
    });
    expect(camel.lockedFields).toEqual(["name", "taxId"]);
    expect(
      linkOf({
        id: "l1",
        person: { id: "p", short_id: "p1", name: "Ada" },
        company: { id: "c1", short_id: "abc", name: "Northwind" },
        title: "CTO",
        created_at: 3,
      }),
    ).toMatchObject({ company: { shortId: "abc" }, title: "CTO", createdAt: 3 });
  });

  it("a person's edit of a locked field keeps it locked", () => {
    const before = customerOf(SNAKE);
    expect(changesOf(before, { name: "Northwind Ltd", taxId: "123" })).toEqual({
      name: "Northwind Ltd",
      unlock: ["name"],
      lock: ["name"],
    });
  });
});
