// Companies and people in the realm's contact directory, with no copy here (decision 76): deals
// hold the directory's ids and every read asks it.

import { describe, expect, it } from "vitest";
import { createMemoryDatabase, memoryStore } from "./memory-store.js";
import {
  createServices,
  listDirectory,
  type ContactDirectory,
  type DirectoryParty,
} from "./services.js";
import type { ServiceContext } from "./types.js";

const ORG = "org_dir";
const ada: ServiceContext = { orgId: ORG, actor: { id: "usr_ada", type: "user" } };

function fakeDirectory() {
  const parties = new Map<string, DirectoryParty>();
  let n = 0;
  const calls = { get: 0 };
  const external = new Map<string, string>();
  const dir: ContactDirectory = {
    async byExternal(_kind, ref) {
      const id = external.get(`${ref.system}:${ref.id}`);
      return id && parties.has(id) ? structuredClone(parties.get(id)!) : undefined;
    },
    async get(ids) {
      calls.get++;
      return ids.flatMap((id) => (parties.has(id) ? [structuredClone(parties.get(id)!)] : []));
    },
    async search(text, kind) {
      const t = text.toLowerCase();
      return [...parties.values()].filter(
        (p) => (!kind || p.kind === kind) && p.name.toLowerCase().includes(t),
      );
    },
    async create(kind, fields) {
      const p: DirectoryParty = { id: `dir_${++n}`, kind, locked: [], ...fields };
      parties.set(p.id, p);
      return structuredClone(p);
    },
    async archive(id) {
      parties.delete(id);
    },
    async update(id, _kind, patch, lock, options) {
      const p = parties.get(id)!;
      const skipped: string[] = [];
      p.locked = p.locked.filter((f) => !options?.unlock?.includes(f));
      for (const [k, v] of Object.entries(patch)) {
        if (p.locked.includes(k) && !lock.includes(k)) {
          skipped.push(k);
          continue;
        }
        if (v === null) delete (p as unknown as Record<string, unknown>)[k];
        else (p as unknown as Record<string, unknown>)[k] = v;
      }
      p.locked = [...new Set([...p.locked, ...lock])];
      return { party: structuredClone(p), skipped };
    },
    async link(personId, companyId, title) {
      const p = parties.get(personId)!;
      const c = parties.get(companyId)!;
      const at = (p.companies ??= []).find((x) => x.id === companyId);
      if (at) {
        if (title) at.title = title;
      } else p.companies.push({ id: c.id, name: c.name, ...(title ? { title } : {}) });
    },
  };
  return { dir, parties, calls, external };
}

function setup() {
  const db = createMemoryDatabase();
  const d = fakeDirectory();
  const svc = createServices({
    open: (orgId) => memoryStore(db, orgId),
    directory: listDirectory(async () => [{ id: "usr_ada", name: "Ada", role: "admin" }]),
    contacts: d.dir,
  });
  return { svc, store: () => memoryStore(db, ORG), ...d };
}

describe("contact directory, no copy", () => {
  it("a new deal's company and contact are created there, linked, and only their ids kept here", async () => {
    const { svc, store, parties } = setup();
    const { dealId } = await svc.createDeal(ada, {
      title: "Pilot",
      companyName: "Northwind",
      contactName: "Ada Lovelace",
    });
    const deal = (await store().get("deal", dealId!))!;
    expect(deal).toMatchObject({ companyRef: "dir_1", personRef: "dir_2" });
    expect(deal.companyId).toBeUndefined();
    expect(await store().get("company", "dir_1")).toBeUndefined();
    expect(parties.get("dir_2")!.companies).toEqual([{ id: "dir_1", name: "Northwind" }]);
  });

  it("lists, the desk and the detail read names and locks from the directory", async () => {
    const { svc, parties } = setup();
    const { dealId } = await svc.createDeal(ada, { title: "Pilot", companyName: "Northwind" });
    parties.get("dir_1")!.name = "Northwind Traders";
    parties.get("dir_1")!.locked = ["name"];
    const list = await svc.listDeals(ada, { scope: "team" });
    expect(list.items[0]!.companyName).toBe("Northwind Traders");
    const desk = await svc.getDesk(ada, { scope: "team" });
    expect(desk.piles.mine[0]!.companyName).toBe("Northwind Traders");
    const detail = await svc.getDeal(ada, { id: dealId });
    expect(detail.company).toMatchObject({ id: "dir_1", name: "Northwind Traders" });
    expect(detail.fieldMeta).toContainEqual(
      expect.objectContaining({ entityId: "dir_1", field: "name", locked: true }),
    );
    expect((await svc.getCompany(ada, { id: "dir_1" })).name).toBe("Northwind Traders");
  });

  it("text search finds deals by a company or contact name the directory knows", async () => {
    const { svc } = setup();
    await svc.createDeal(ada, { title: "Pilot", companyName: "Northwind", contactName: "Grace" });
    await svc.createDeal(ada, { title: "Other" });
    expect(
      (await svc.listDeals(ada, { scope: "team", q: "north" })).items.map((d) => d.title),
    ).toEqual(["Pilot"]);
    const hits = await svc.search(ada, { q: "grace" });
    expect(hits).toContainEqual(expect.objectContaining({ kind: "person", label: "Grace" }));
  });

  it("the drawer picks records, edits them there with a lock, and titles the contact's link", async () => {
    const { svc, parties } = setup();
    const company = await fakeCreate(parties, "company", "Base9");
    const person = await fakeCreate(parties, "person", "Hasan");
    const { dealId } = await svc.createDeal(ada, { title: "Renewal" });
    await svc.updateDeal(ada, {
      id: dealId,
      companyDirectoryId: company,
      personDirectoryId: person,
    });
    expect(parties.get(person)!.companies).toEqual([{ id: company, name: "Base9" }]);
    await svc.updateDeal(ada, {
      id: dealId,
      company: { website: "https://base9.tech" },
      person: { role: "CEO", email: "hasan@base9.tech" },
    });
    expect(parties.get(company)).toMatchObject({
      website: "https://base9.tech",
      locked: ["website"],
    });
    expect(parties.get(person)).toMatchObject({ email: "hasan@base9.tech", locked: ["email"] });
    expect(parties.get(person)!.companies![0]!.title).toBe("CEO");
    await expect(svc.updateDeal(ada, { id: dealId, companyDirectoryId: person })).rejects.toThrow(
      /Unknown company/,
    );
    await svc.updateDeal(ada, { id: dealId, companyDirectoryId: null });
    expect((await svc.getDeal(ada, { id: dealId })).company).toBeUndefined();
  });

  it("finds parties by another system's id, and upserted deals link to them by either id", async () => {
    const { svc, store, parties, external } = setup();
    const company = await fakeCreate(parties, "company", "Base9");
    const person = await fakeCreate(parties, "person", "Hasan");
    external.set("hubspot:c-1", company);
    const found = await svc.lookupExternal(ada, {
      entityType: "company",
      system: "hubspot",
      externalId: "c-1",
    });
    expect(found).toMatchObject({ id: company, record: { name: "Base9" } });
    await expect(
      svc.lookupExternal(ada, { entityType: "person", system: "hubspot", externalId: "c-1" }),
    ).rejects.toThrow(/not found|person hubspot:c-1/i);
    const r = await svc.upsertDeals(ada, {
      items: [
        {
          external: { system: "hubspot", id: "d-1" },
          title: "Renewal",
          company: { external: { system: "hubspot", id: "c-1" } },
          person: { id: person },
        },
      ],
    });
    const deal = (await store().get("deal", r.items[0]!.id))!;
    expect(deal).toMatchObject({ companyRef: company, personRef: person });
    expect(deal.companyId).toBeUndefined();
    await expect(
      svc.upsertDeals(ada, {
        items: [
          { external: { system: "hubspot", id: "d-2" }, title: "X", company: { id: person } },
        ],
      }),
    ).rejects.toThrow(/Unknown company/);
  });

  it("logs directory writes in the command, and undo archives what it made and puts back what it changed", async () => {
    const { svc, store, parties } = setup();
    const created = await svc.createDeal(ada, {
      title: "Pilot",
      companyName: "Northwind",
      contactName: "Ada Lovelace",
    });
    const deal = (await store().get("deal", created.dealId!))!;
    const company = deal.companyRef!;
    const person = deal.personRef!;
    parties.get(company)!.website = "https://old.example";
    const edit = await svc.updateDeal(ada, {
      id: created.dealId,
      company: { website: "https://northwind.example", country: "TR" },
      person: { email: "ada@northwind.example" },
    });
    const feed = await svc.eventsSince(ada, { since: 0 });
    const actions = feed.events.map((e) => `${e.action} ${e.entityId}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        `company.created ${company}`,
        `person.created ${person}`,
        `company.updated ${company}`,
        `person.updated ${person}`,
      ]),
    );
    expect(parties.get(company)).toMatchObject({ locked: ["website", "country"] });
    await svc.undo(ada, { commandId: edit.commandId });
    expect(parties.get(company)).toMatchObject({ website: "https://old.example", locked: [] });
    expect(parties.get(company)!.country).toBeUndefined();
    expect(parties.get(person)!.email).toBeUndefined();
    await svc.undo(ada, { commandId: created.commandId });
    expect(parties.has(company)).toBe(false);
    expect(parties.has(person)).toBe(false);
  });

  it("undo keeps a company another deal uses", async () => {
    const { svc, store, parties } = setup();
    const created = await svc.createDeal(ada, { title: "Pilot", companyName: "Northwind" });
    const company = (await store().get("deal", created.dealId!))!.companyRef!;
    const second = await svc.createDeal(ada, { title: "Second" });
    await svc.updateDeal(ada, { id: second.dealId, companyDirectoryId: company });
    await expect(svc.undo(ada, { commandId: created.commandId })).rejects.toMatchObject({
      code: "conflict",
    });
    expect(parties.has(company)).toBe(true);
  });

  it("an agent's edit there respects people's locks and sets none", async () => {
    const { svc, parties } = setup();
    const agent: ServiceContext = { orgId: ORG, actor: { id: "agt_claude", type: "mcp" } };
    const { dealId } = await svc.createDeal(ada, { title: "Pilot", companyName: "Northwind" });
    const edit = await svc.updateDeal(agent, {
      id: dealId,
      company: { website: "https://n.example" },
    });
    expect(parties.get("dir_1")).toMatchObject({ website: "https://n.example", locked: [] });
    // Its undo puts the value back and touches no lock (a person's step there).
    const update = parties.get("dir_1")!;
    await svc.undo(agent, { commandId: edit.commandId });
    expect(update.website).toBeUndefined();
    expect(update.locked).toEqual([]);
  });

  it("agents' batch writes of companies and people are refused until they can reach it", async () => {
    const { svc } = setup();
    await expect(
      svc.upsertCompanies(ada, { items: [{ external: { system: "crm", id: "1" }, name: "X" }] }),
    ).rejects.toThrow(/contact directory/);
  });
});

async function fakeCreate(
  parties: Map<string, DirectoryParty>,
  kind: "company" | "person",
  name: string,
): Promise<string> {
  const id = `seed_${parties.size + 1}`;
  parties.set(id, { id, kind, name, locked: [] });
  return id;
}
