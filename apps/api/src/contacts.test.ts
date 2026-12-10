// What quillpath sends customers-service: clears as null (0.9.0), address parts on their own,
// locks only when asked, and another system's id as `<system>:<id>`.

import { describe, expect, it } from "vitest";
import { customersDirectory } from "./contacts.ts";

const CUSTOMER = {
  id: "c1",
  short_id: "c1",
  external_id: null,
  kind: "company",
  roles: ["customer"],
  name: "Northwind",
  website: null,
  locked_fields: [],
  email: null,
  phone: null,
  tax_id: null,
  currency: null,
  address: null,
  metadata: {},
  created_at: 0,
  updated_at: 0,
};

function fake() {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes("external_id=hubspot%3Amissing"))
      return Response.json({ error: { code: "not_found", message: "no" } }, { status: 404 });
    if (url.includes("external_id=")) return Response.json({ customer: CUSTOMER });
    if (url.includes("/links")) return Response.json({ links: [] });
    if (method === "PATCH") return Response.json({ customer: CUSTOMER, skipped_fields: [] });
    return Response.json({ customer: CUSTOMER });
  }) as typeof globalThis.fetch;
  const dir = customersDirectory({
    serviceUrl: "http://customers.test",
    bearer: "realm-token",
    orgId: "org_1",
    fetch,
  });
  return { dir, calls };
}

describe("the contact directory client", () => {
  it("sends a cleared field as null and address parts on their own, with no lock for an agent", async () => {
    const { dir, calls } = fake();
    await dir.update("c1", "company", { website: null, country: "TR", email: "" }, []);
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.body).toEqual({ website: null, email: null, address: { country: "TR" } });
  });

  it("locks what a person set, and an undo unlocks without locking", async () => {
    const { dir, calls } = fake();
    await dir.update("c1", "company", { domain: "n.example" }, ["domain"]);
    await dir.update("c1", "company", { website: null }, [], { unlock: ["website"] });
    const [set, undo] = calls.filter((c) => c.method === "PATCH");
    expect(set!.body).toEqual({
      website: "https://n.example",
      unlock: ["website"],
      lock: ["website"],
    });
    expect(undo!.body).toEqual({ website: null, unlock: ["website"] });
  });

  it("finds a record by <system>:<id>, and answers nothing for a 404", async () => {
    const { dir, calls } = fake();
    expect(await dir.byExternal!("company", { system: "hubspot", id: "42" })).toMatchObject({
      id: "c1",
    });
    expect(calls[0]!.url).toContain("external_id=hubspot%3A42");
    expect(await dir.byExternal!("company", { system: "hubspot", id: "missing" })).toBeUndefined();
  });
});
