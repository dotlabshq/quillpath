// Companies and people in baseworks' customers-service (decisions 73 and 76). quillpath keeps
// no copy: core asks this directory for every read and write, with the caller's own token (the
// one token travels: the person's).
//
// What maps where (quillpath ← → customers-service):
//   company  name, website (domain is its host), taxId ↔ tax_id, address ↔ address.line1,
//            country ↔ address.country
//   person   name, email, phone; a person's companies and titles are their links
// A field a person sets is unlocked for that write and locked after it. A value cleared in
// quillpath is cleared there (customers-service 0.9.0).
//
// Every caller reaches it with its realm token: a person's, an agent's, or what auth-service
// exchanged an API key for (decision 79). customers-service decides what each may do.

import {
  CustomersClient,
  CustomersError,
  type Address,
  type AddressPatch,
  type CreateCustomerInput,
  type Customer,
  type UpdateCustomerInput,
} from "@baseworks/customers";
import {
  ServiceError,
  type ContactDirectory,
  type DirectoryParty,
  type PartyFields,
} from "@quillpath/core";
import { HttpError } from "./errors.ts";

type LockableField = NonNullable<UpdateCustomerInput["lock"]>[number];

/** quillpath's field → the directory's lockable field. */
const LOCKS: Record<string, LockableField> = {
  name: "name",
  website: "website",
  domain: "website",
  taxId: "tax_id",
  address: "address",
  country: "address",
  email: "email",
  phone: "phone",
};
// `domain` is the website's host: it is locked with the website.
const COMPANY_FIELDS = ["name", "website", "domain", "taxId", "address", "country"];
const PERSON_FIELDS = ["name", "email", "phone"];

/** customers-service's API base from its address: `<CUSTOMERS_SERVICE_URL>/api`. */
export function customersApiBase(serviceUrl: string): string {
  return `${serviceUrl.replace(/\/+$/, "")}/api`;
}

function hostOf(website: string | null): string | undefined {
  if (!website) return undefined;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(website) ? website : `https://${website}`);
    return url.hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

function partyOf(c: Customer): DirectoryParty {
  const kind = c.kind === "person" ? "person" : "company";
  const p: DirectoryParty = { id: c.id, kind, name: c.name, locked: [] };
  if (kind === "company") {
    const domain = hostOf(c.website);
    if (c.website) p.website = c.website;
    if (domain) p.domain = domain;
    if (c.tax_id) p.taxId = c.tax_id;
    if (c.address?.line1) p.address = c.address.line1;
    if (c.address?.country) p.country = c.address.country;
  }
  if (c.email) p.email = c.email;
  if (c.phone) p.phone = c.phone;
  const ours = kind === "company" ? COMPANY_FIELDS : PERSON_FIELDS;
  p.locked = ours.filter((f) => c.locked_fields.includes(LOCKS[f]!));
  return p;
}

type Write = Omit<UpdateCustomerInput, "lock" | "unlock">;

/**
 * quillpath's fields → the directory's PATCH. A field given empty or null is cleared there;
 * `address` and `country` are parts of one address, each set or cleared on its own.
 */
function writeOf(patch: Partial<Record<keyof PartyFields, string | null>>): Write {
  const out: Write = {};
  const val = (v: string | null | undefined) =>
    typeof v === "string" && v.trim() ? v.trim() : null;
  if ("name" in patch) {
    const name = val(patch.name);
    if (name) out.name = name; // a name cannot be cleared
  }
  if ("email" in patch) out.email = val(patch.email);
  if ("phone" in patch) out.phone = val(patch.phone);
  if ("taxId" in patch) out.tax_id = val(patch.taxId);
  if ("website" in patch || "domain" in patch) {
    const domain = val(patch.domain);
    out.website = val(patch.website) ?? (domain ? `https://${domain}` : null);
  }
  if ("address" in patch || "country" in patch) {
    const address: AddressPatch = {};
    if ("address" in patch) address.line1 = val(patch.address);
    if ("country" in patch) address.country = val(patch.country);
    out.address = address;
  }
  return out;
}

/** A new record: only the fields that have a value. */
function createOf(fields: PartyFields): Omit<CreateCustomerInput, "name" | "kind"> {
  const w = writeOf(fields);
  const out: Omit<CreateCustomerInput, "name" | "kind"> = {};
  if (w.email) out.email = w.email;
  if (w.phone) out.phone = w.phone;
  if (w.tax_id) out.tax_id = w.tax_id;
  if (w.website) out.website = w.website;
  const address: Address = {};
  if (w.address?.line1) address.line1 = w.address.line1;
  if (w.address?.country) address.country = w.address.country;
  if (Object.keys(address).length) out.address = address;
  return out;
}

const locksOf = (fields: readonly string[]): LockableField[] => [
  ...new Set(fields.map((f) => LOCKS[f]).filter((f): f is LockableField => Boolean(f))),
];

function upstream(e: unknown): never {
  if (e instanceof CustomersError) {
    if (e.status === 400 || e.status === 422)
      throw new ServiceError("invalid", `The contact directory refused it: ${e.message}`);
    if (e.status === 403)
      throw new ServiceError("forbidden", "The contact directory does not allow this here");
    if (e.status === 404) throw new ServiceError("not_found", "Not in the contact directory");
    if (e.status === 409) throw new ServiceError("conflict", e.message);
  }
  if (e instanceof ServiceError) throw e;
  console.warn(
    `api: contact directory call failed (${e instanceof CustomersError ? e.status : (e as Error).name})`,
  );
  throw new HttpError("upstream", "The contact directory is unavailable");
}

const PAGE = 100;

/** customers-service as the signed-in person: their token, the canonical org id. */
export function customersDirectory(opts: {
  serviceUrl: string;
  bearer: string;
  orgId: string;
  fetch?: typeof fetch;
}): ContactDirectory {
  const client = new CustomersClient({
    baseUrl: customersApiBase(opts.serviceUrl),
    token: opts.bearer,
    orgId: opts.orgId,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });

  /** A person's companies with their titles (their links). */
  async function withCompanies(p: DirectoryParty): Promise<DirectoryParty> {
    if (p.kind !== "person") return p;
    const links = await client.links(p.id);
    p.companies = links.map((l) => ({
      id: l.company.id,
      name: l.company.name,
      ...(l.title ? { title: l.title } : {}),
    }));
    return p;
  }

  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      return upstream(e);
    }
  };

  return {
    get: (ids) =>
      call(async () => {
        const out: DirectoryParty[] = [];
        for (let i = 0; i < ids.length; i += PAGE) {
          const found = await client.getMany([...ids.slice(i, i + PAGE)]);
          out.push(...(await Promise.all(found.map((c) => withCompanies(partyOf(c))))));
        }
        return out;
      }),
    search: (text, kind, limit = 25) =>
      call(async () =>
        (await client.page({ q: text, limit, ...(kind ? { kind } : {}) })).customers.map(partyOf),
      ),
    create: (kind, fields) =>
      call(async () => {
        const c = await client.create({ ...createOf(fields), name: fields.name, kind });
        return withCompanies(partyOf(c));
      }),
    update: (id, _kind, patch, lock, options) =>
      call(async () => {
        const locks = locksOf(lock);
        const unlock = locksOf([...lock, ...(options?.unlock ?? [])]);
        const r = await client.updateWithResult(id, {
          ...writeOf(patch),
          ...(unlock.length ? { unlock } : {}),
          ...(locks.length ? { lock: locks } : {}),
        });
        const back: Record<string, string> = { tax_id: "taxId" };
        return {
          party: await withCompanies(partyOf(r.customer)),
          skipped: r.skipped_fields.map((f) => back[f] ?? f),
        };
      }),
    archive: (id) => call(() => client.delete(id)),
    // The directory keeps one external id per record, with no system: quillpath writes and reads
    // it as `<system>:<id>`.
    byExternal: (_kind, ref) =>
      call(async () => {
        try {
          return await withCompanies(
            partyOf(await client.getByExternalId(`${ref.system}:${ref.id}`)),
          );
        } catch (e) {
          if (e instanceof CustomersError && e.status === 404) return undefined;
          throw e;
        }
      }),
    link: (personId, companyId, title) =>
      call(async () => {
        const links = await client.links(personId);
        const have = links.find((l) => l.company.id === companyId);
        if (!have) await client.link(personId, companyId, title);
        else if (title && have.title !== title) await client.retitleLink(personId, have.id, title);
      }),
  };
}
