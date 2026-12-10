// The Customers screen's client for customers-service (decision 74), through the web's
// same-origin door /app/api/customers/* (lib/server/proxy.ts), which adds the person's token.
// The shapes are customers-service's own (camelCase on the wire); nothing here is quillpath's.

import { APP_BASE } from "./boot";

export type CustomerKind = "company" | "person";
export type CustomerRole = "customer" | "supplier" | "employee" | "partner";
export const CUSTOMER_ROLES: readonly CustomerRole[] = [
  "customer",
  "supplier",
  "employee",
  "partner",
];
export type LockableField =
  "name" | "email" | "phone" | "website" | "taxId" | "currency" | "address";

export interface Address {
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export interface Customer {
  id: string;
  shortId: string;
  externalId: string | null;
  kind: CustomerKind;
  roles: CustomerRole[];
  name: string;
  website: string | null;
  lockedFields: LockableField[];
  email: string | null;
  phone: string | null;
  taxId: string | null;
  currency: string | null;
  address: Address | null;
  metadata: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface CustomerInput {
  name?: string;
  kind?: CustomerKind;
  roles?: CustomerRole[];
  website?: string;
  email?: string;
  phone?: string;
  taxId?: string;
  currency?: string;
  address?: Address;
  externalId?: string;
  lock?: LockableField[];
  unlock?: LockableField[];
}

export interface LinkParty {
  id: string;
  shortId: string;
  name: string;
}
export interface CustomerLink {
  id: string;
  person: LinkParty;
  company: LinkParty;
  title: string | null;
  createdAt: number;
}

export class CustomersError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface CustomersClient {
  page(opts: {
    q?: string;
    kind?: CustomerKind;
    cursor?: string;
    limit?: number;
  }): Promise<{ customers: Customer[]; nextCursor: string | null }>;
  get(id: string): Promise<Customer>;
  create(input: CustomerInput & { name: string }): Promise<Customer>;
  update(
    id: string,
    input: CustomerInput,
  ): Promise<{ customer: Customer; skippedFields: string[] }>;
  archive(id: string): Promise<void>;
  restore(id: string): Promise<Customer>;
  links(id: string): Promise<CustomerLink[]>;
  link(id: string, to: string, title?: string): Promise<CustomerLink>;
  retitle(id: string, linkId: string, title: string): Promise<CustomerLink>;
  unlink(id: string, linkId: string): Promise<void>;
}

type Wire = Record<string, unknown>;
const pick = (o: Wire, snake: string, camel: string) =>
  o[snake] !== undefined ? o[snake] : o[camel];

/**
 * customers-service answers in snake_case from 0.6.0 (the realm's wire, ADR-043) and in
 * camelCase before it; the screen reads either into one shape. Requests keep the names both
 * versions accept.
 */
export function customerOf(o: Wire): Customer {
  const a = (o["address"] ?? null) as Wire | null;
  return {
    id: o["id"] as string,
    shortId: pick(o, "short_id", "shortId") as string,
    externalId: (pick(o, "external_id", "externalId") ?? null) as string | null,
    kind: o["kind"] as CustomerKind,
    roles: (o["roles"] ?? []) as CustomerRole[],
    name: o["name"] as string,
    website: (o["website"] ?? null) as string | null,
    lockedFields: ((pick(o, "locked_fields", "lockedFields") ?? []) as string[]).map((f) =>
      f === "tax_id" ? "taxId" : f,
    ) as LockableField[],
    email: (o["email"] ?? null) as string | null,
    phone: (o["phone"] ?? null) as string | null,
    taxId: (pick(o, "tax_id", "taxId") ?? null) as string | null,
    currency: (o["currency"] ?? null) as string | null,
    address: a
      ? {
          ...(a as Address),
          ...(pick(a, "postal_code", "postalCode") !== undefined
            ? { postalCode: pick(a, "postal_code", "postalCode") as string }
            : {}),
        }
      : null,
    metadata: (o["metadata"] ?? {}) as Record<string, unknown>,
    createdAt: pick(o, "created_at", "createdAt") as number,
    updatedAt: pick(o, "updated_at", "updatedAt") as number,
  };
}

function partyOf(o: Wire): LinkParty {
  return {
    id: o["id"] as string,
    shortId: pick(o, "short_id", "shortId") as string,
    name: o["name"] as string,
  };
}

export function linkOf(o: Wire): CustomerLink {
  return {
    id: o["id"] as string,
    person: partyOf(o["person"] as Wire),
    company: partyOf(o["company"] as Wire),
    title: (o["title"] ?? null) as string | null,
    createdAt: pick(o, "created_at", "createdAt") as number,
  };
}

const skippedOf = (o: Wire) =>
  ((pick(o, "skipped_fields", "skippedFields") ?? []) as string[]).map((f) =>
    f === "tax_id" ? "taxId" : f,
  );

export function customersClient(orgId: string, f: typeof fetch = fetch): CustomersClient {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await f(`${APP_BASE}/api/customers${path}`, {
      method,
      headers: {
        "X-Org-Id": orgId,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
    });
    if (res.status === 204) return undefined as T;
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      // customers-service answers { error, message }; the web's door { error: { code, message } }.
      const err = data["error"];
      const code =
        typeof err === "string"
          ? err
          : ((err as { code?: string } | undefined)?.code ?? `http_${res.status}`);
      const message =
        (typeof err === "object" ? (err as { message?: string } | null)?.message : undefined) ??
        (data["message"] as string | undefined) ??
        code;
      throw new CustomersError(res.status, code, message);
    }
    return data as T;
  }
  const enc = encodeURIComponent;
  return {
    async page({ q, kind, cursor, limit = 25 }) {
      const p = new URLSearchParams({ limit: String(limit) });
      if (q) p.set("q", q);
      if (kind) p.set("kind", kind);
      if (cursor) p.set("cursor", cursor);
      const r = await call<Wire>("GET", `/customers?${p}`);
      return {
        customers: ((r["customers"] ?? []) as Wire[]).map(customerOf),
        nextCursor: (pick(r, "next_cursor", "nextCursor") ?? null) as string | null,
      };
    },
    async get(id) {
      return customerOf((await call<Wire>("GET", `/customers/${enc(id)}`))["customer"] as Wire);
    },
    async create(input) {
      return customerOf((await call<Wire>("POST", "/customers", input))["customer"] as Wire);
    },
    async update(id, input) {
      const r = await call<Wire>("PATCH", `/customers/${enc(id)}`, input);
      return { customer: customerOf(r["customer"] as Wire), skippedFields: skippedOf(r) };
    },
    async archive(id) {
      await call<void>("DELETE", `/customers/${enc(id)}`);
    },
    async restore(id) {
      return customerOf(
        (await call<Wire>("POST", `/customers/${enc(id)}/restore`))["customer"] as Wire,
      );
    },
    async links(id) {
      const r = await call<Wire>("GET", `/customers/${enc(id)}/links`);
      return ((r["links"] ?? []) as Wire[]).map(linkOf);
    },
    async link(id, to, title) {
      const r = await call<Wire>("POST", `/customers/${enc(id)}/links`, {
        to,
        ...(title ? { title } : {}),
      });
      return linkOf(r["link"] as Wire);
    },
    async retitle(id, linkId, title) {
      const r = await call<Wire>("PATCH", `/customers/${enc(id)}/links/${enc(linkId)}`, { title });
      return linkOf(r["link"] as Wire);
    },
    async unlink(id, linkId) {
      await call<void>("DELETE", `/customers/${enc(id)}/links/${enc(linkId)}`);
    },
  };
}

/** What changed between the form and the record, as a PATCH a person sends. */
export function changesOf(before: Customer, form: CustomerInput): CustomerInput {
  const out: CustomerInput = {};
  const str = (v: string | null | undefined) => (v ?? "").trim();
  for (const k of ["name", "website", "email", "phone", "taxId", "currency"] as const) {
    const next = str(form[k]);
    if (next !== str(before[k]) && next !== "") out[k] = next;
  }
  const addr = (a: Address | null | undefined) => JSON.stringify(a ?? {});
  if (form.address && addr(clean(form.address)) !== addr(clean(before.address ?? {})))
    out.address = clean(form.address);
  if (form.roles && [...form.roles].sort().join() !== [...before.roles].sort().join())
    out.roles = form.roles;
  // A field a person locked stays locked: unlocked for this write, locked again after it.
  const held = (Object.keys(out) as string[]).filter((k): k is LockableField =>
    before.lockedFields.includes(k as LockableField),
  );
  if (held.length) {
    out.unlock = held;
    out.lock = held;
  }
  return out;
}

function clean(a: Address): Address {
  const out: Address = {};
  for (const [k, v] of Object.entries(a))
    if (typeof v === "string" && v.trim()) out[k as keyof Address] = v.trim();
  return out;
}
