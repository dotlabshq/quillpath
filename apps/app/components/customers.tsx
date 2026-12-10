"use client";

// Customers: the realm's contact directory (baseworks customers-service), decision 74. A list
// with search and a company/person filter, a slide-over to create or edit one, its links
// (a person's companies, a company's people) and archive with restore. Every call goes to
// customers-service as the signed-in person through /api/customers; quillpath stores nothing
// here and adds no rule (org decides customer.read / customer.write / customer.archive).

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Attention,
  Button,
  ConfirmDialog,
  Field,
  FormError,
  PageHead,
  Pill,
  SlideOver,
  Table,
  type ConfirmRequest,
} from "@baseworks/ui";
import { useApp } from "@/lib/app-state";
import {
  CUSTOMER_ROLES,
  changesOf,
  customersClient,
  type Customer,
  type CustomerInput,
  type CustomerKind,
  type CustomerLink,
  type CustomerRole,
  type CustomersClient,
  type LockableField,
} from "@/lib/customers";
import type { Translate } from "@/lib/i18n";

type Editing = { mode: "new"; kind: CustomerKind } | { mode: "edit"; customer: Customer };

export function Customers() {
  const { t, boot, session } = useApp();
  const orgId = session?.workspace.id ?? boot.orgId;
  const client = useMemo(() => customersClient(orgId), [orgId]);

  if (!boot.customers)
    return (
      <div className="qp-settings">
        <PageHead title={t("cust.title")} />
        <Attention tone="accent">{t("cust.unavailable")}</Attention>
      </div>
    );
  return <Directory client={client} workspace={session?.workspace.name ?? ""} t={t} />;
}

function Directory({
  client,
  workspace,
  t,
}: {
  client: CustomersClient;
  workspace: string;
  t: Translate;
}) {
  const { notify } = useApp();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<CustomerKind | undefined>(undefined);
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [archived, setArchived] = useState<Customer | null>(null);

  // Search waits for a pause in typing.
  useEffect(() => {
    const id = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    let live = true;
    client
      .page({ ...(query ? { q: query } : {}), ...(kind ? { kind } : {}) })
      .then((p) => {
        if (!live) return;
        setRows(p.customers);
        setNext(p.nextCursor);
        setError(null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, query, kind, reload]);

  const more = async () => {
    if (!next) return;
    const p = await client.page({
      ...(query ? { q: query } : {}),
      ...(kind ? { kind } : {}),
      cursor: next,
    });
    setRows((r) => [...(r ?? []), ...p.customers]);
    setNext(p.nextCursor);
  };

  const done = (message: string) => {
    notify(message);
    setEditing(null);
    setReload((n) => n + 1);
  };

  return (
    <div className="qp-settings qp-customers">
      <PageHead
        title={t("cust.title")}
        actions={
          <div className="qp-cust-actions">
            <Button tone="ghost" small onClick={() => setEditing({ mode: "new", kind: "person" })}>
              {t("cust.newPerson")}
            </Button>
            <Button small onClick={() => setEditing({ mode: "new", kind: "company" })}>
              {t("cust.newCompany")}
            </Button>
          </div>
        }
      >
        {t("cust.sub", { name: workspace })}
      </PageHead>

      {archived && (
        <Attention
          tone="accent"
          action={t("cust.restore")}
          onAction={() =>
            void client
              .restore(archived.id)
              .then(() => {
                setArchived(null);
                done(t("cust.restored", { name: archived.name }));
              })
              .catch((e: Error) => notify(e.message))
          }
        >
          {t("cust.archived", { name: archived.name })}
        </Attention>
      )}

      <div className="qp-cust-bar">
        <input
          className="qp-cust-search"
          type="search"
          value={q}
          placeholder={t("cust.search")}
          aria-label={t("cust.search")}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="qp-cust-kinds" role="tablist">
          {(
            [
              [undefined, t("cust.all")],
              ["company", t("cust.companies")],
              ["person", t("cust.people")],
            ] as const
          ).map(([k, label]) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={kind === k}
              className={kind === k ? "on" : ""}
              onClick={() => setKind(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && <FormError>{t("cust.loadError", { message: error })}</FormError>}

      <Table
        columns={[t("cust.colName"), t("cust.colContact"), t("cust.colPhone"), t("cust.colRoles")]}
        note={error ? undefined : rows === null ? t("app.loading") : t("cust.empty")}
      >
        {(rows ?? []).map((c) => (
          <tr
            key={c.id}
            className="qp-cust-row"
            onClick={() => setEditing({ mode: "edit", customer: c })}
          >
            <td>
              <span className="qp-cust-name">{c.name}</span>{" "}
              <Pill tone={c.kind === "company" ? "acc" : "neutral"}>
                {c.kind === "company" ? t("cust.company") : t("cust.person")}
              </Pill>
            </td>
            <td>{c.kind === "company" ? (c.website ?? c.email ?? "") : (c.email ?? "")}</td>
            <td>{c.phone ?? ""}</td>
            <td>{c.roles.map((r) => t(`role.${r}`)).join(", ")}</td>
          </tr>
        ))}
      </Table>
      {next && (
        <div className="qp-cust-more">
          <Button tone="ghost" small onClick={() => void more()}>
            {t("cust.more")}
          </Button>
        </div>
      )}

      {editing && (
        <Editor
          key={editing.mode === "edit" ? editing.customer.id : `new-${editing.kind}`}
          editing={editing}
          client={client}
          t={t}
          onClose={() => setEditing(null)}
          onSaved={done}
          onArchived={(c) => {
            setArchived(c);
            setEditing(null);
            setReload((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

interface Form {
  name: string;
  website: string;
  email: string;
  phone: string;
  taxId: string;
  currency: string;
  line1: string;
  city: string;
  country: string;
  roles: CustomerRole[];
}

function formOf(c: Customer | null): Form {
  return {
    name: c?.name ?? "",
    website: c?.website ?? "",
    email: c?.email ?? "",
    phone: c?.phone ?? "",
    taxId: c?.taxId ?? "",
    currency: c?.currency ?? "",
    line1: c?.address?.line1 ?? "",
    city: c?.address?.city ?? "",
    country: c?.address?.country ?? "",
    roles: c?.roles ?? ["customer"],
  };
}

function inputOf(f: Form): CustomerInput {
  const s = (v: string) => (v.trim() ? v.trim() : undefined);
  const address = { line1: s(f.line1), city: s(f.city), country: s(f.country) };
  const out: CustomerInput = { name: f.name.trim(), roles: f.roles };
  for (const k of ["website", "email", "phone", "taxId", "currency"] as const) {
    const v = s(f[k]);
    if (v) out[k] = v;
  }
  if (address.line1 || address.city || address.country)
    out.address = Object.fromEntries(Object.entries(address).filter(([, v]) => v)) as NonNullable<
      CustomerInput["address"]
    >;
  return out;
}

function Editor({
  editing,
  client,
  t,
  onClose,
  onSaved,
  onArchived,
}: {
  editing: Editing;
  client: CustomersClient;
  t: Translate;
  onClose: () => void;
  onSaved: (message: string) => void;
  onArchived: (c: Customer) => void;
}) {
  const current = editing.mode === "edit" ? editing.customer : null;
  const kind = current?.kind ?? (editing.mode === "new" ? editing.kind : "company");
  const [form, setForm] = useState<Form>(() => formOf(current));
  const [locked, setLocked] = useState<LockableField[]>(current?.lockedFields ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const toggleLock = async (field: LockableField) => {
    if (!current) return;
    const on = locked.includes(field);
    try {
      const r = await client.update(current.id, on ? { unlock: [field] } : { lock: [field] });
      setLocked(r.customer.lockedFields);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = inputOf(form);
      if (!current) {
        const created = await client.create({ ...input, name: input.name ?? "", kind });
        onSaved(t("cust.created", { name: created.name }));
        return;
      }
      const patch = changesOf({ ...current, lockedFields: locked }, input);
      if (Object.keys(patch).length === 0) return onClose();
      const r = await client.update(current.id, patch);
      onSaved(
        r.skippedFields.length
          ? t("cust.skipped", { fields: r.skippedFields.join(", ") })
          : t("cust.saved", { name: r.customer.name }),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const lockButton = (field: LockableField) =>
    current ? (
      <button
        type="button"
        className={`qp-cust-lock${locked.includes(field) ? " on" : ""}`}
        title={t("cust.lockHint")}
        aria-label={`${locked.includes(field) ? t("cust.unlock") : t("cust.lock")}: ${field}`}
        aria-pressed={locked.includes(field)}
        onClick={() => void toggleLock(field)}
      >
        {locked.includes(field) ? `🔒 ${t("cust.locked")}` : t("cust.lock")}
      </button>
    ) : null;

  const title = current
    ? current.name
    : kind === "company"
      ? t("cust.newCompany")
      : t("cust.newPerson");

  return (
    <SlideOver
      open
      onClose={onClose}
      title={title}
      footer={
        <div className="qp-cust-foot">
          {current && (
            <Button
              tone="danger"
              small
              onClick={() =>
                setConfirm({
                  title: t("cust.archiveTitle", { name: current.name }),
                  intro: t("cust.archiveIntro"),
                  confirmLabel: t("cust.archive"),
                  onConfirm: async () => {
                    await client.archive(current.id);
                    onArchived(current);
                  },
                })
              }
            >
              {t("cust.archive")}
            </Button>
          )}
          <span className="qp-grow" />
          <Button tone="ghost" small onClick={onClose}>
            {t("cust.cancel")}
          </Button>
          <Button small type="submit" form="qp-cust-form" disabled={busy || !form.name.trim()}>
            {current ? t("cust.save") : t("cust.create")}
          </Button>
        </div>
      }
    >
      <form id="qp-cust-form" className="qp-cust-form" onSubmit={(e) => void submit(e)}>
        {error && <FormError>{error}</FormError>}
        <Field label={t("cust.name")} htmlFor="cust-name">
          <div className="qp-cust-field">
            <input id="cust-name" value={form.name} onChange={set("name")} required autoFocus />
            {lockButton("name")}
          </div>
        </Field>
        {kind === "company" && (
          <Field label={t("cust.website")} htmlFor="cust-website">
            <div className="qp-cust-field">
              <input
                id="cust-website"
                value={form.website}
                onChange={set("website")}
                placeholder="https://"
              />
              {lockButton("website")}
            </div>
          </Field>
        )}
        <Field label={t("cust.email")} htmlFor="cust-email">
          <div className="qp-cust-field">
            <input id="cust-email" type="email" value={form.email} onChange={set("email")} />
            {lockButton("email")}
          </div>
        </Field>
        <Field label={t("cust.phone")} htmlFor="cust-phone">
          <div className="qp-cust-field">
            <input id="cust-phone" value={form.phone} onChange={set("phone")} />
            {lockButton("phone")}
          </div>
        </Field>
        {kind === "company" && (
          <>
            <Field label={t("cust.taxId")} htmlFor="cust-tax">
              <div className="qp-cust-field">
                <input id="cust-tax" value={form.taxId} onChange={set("taxId")} />
                {lockButton("taxId")}
              </div>
            </Field>
            <Field label={t("cust.currency")} htmlFor="cust-cur">
              <div className="qp-cust-field">
                <input
                  id="cust-cur"
                  value={form.currency}
                  onChange={set("currency")}
                  maxLength={3}
                  placeholder="TRY"
                />
                {lockButton("currency")}
              </div>
            </Field>
            <Field label={t("cust.addressLine")} htmlFor="cust-line1">
              <div className="qp-cust-field">
                <input id="cust-line1" value={form.line1} onChange={set("line1")} />
                {lockButton("address")}
              </div>
            </Field>
            <div className="qp-cust-two">
              <Field label={t("cust.city")} htmlFor="cust-city">
                <input id="cust-city" value={form.city} onChange={set("city")} />
              </Field>
              <Field label={t("cust.country")} htmlFor="cust-country">
                <input id="cust-country" value={form.country} onChange={set("country")} />
              </Field>
            </div>
          </>
        )}
        <Field label={t("cust.roles")}>
          <div className="qp-cust-roles">
            {CUSTOMER_ROLES.map((r) => (
              <label key={r}>
                <input
                  type="checkbox"
                  checked={form.roles.includes(r)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      roles: e.target.checked ? [...f.roles, r] : f.roles.filter((x) => x !== r),
                    }))
                  }
                />{" "}
                {t(`role.${r}`)}
              </label>
            ))}
          </div>
        </Field>
      </form>
      {current && <Links customer={current} client={client} t={t} />}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </SlideOver>
  );
}

function Links({
  customer,
  client,
  t,
}: {
  customer: Customer;
  client: CustomersClient;
  t: Translate;
}) {
  const [links, setLinks] = useState<CustomerLink[] | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Customer[]>([]);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const other: CustomerKind = customer.kind === "person" ? "company" : "person";

  useEffect(() => {
    client.links(customer.id).then(setLinks, (e: Error) => setError(e.message));
  }, [client, customer.id, reload]);

  useEffect(() => {
    if (!q.trim()) return setFound([]);
    const id = setTimeout(() => {
      client.page({ q: q.trim(), kind: other, limit: 6 }).then(
        (p) => setFound(p.customers),
        () => setFound([]),
      );
    }, 250);
    return () => clearTimeout(id);
  }, [client, q, other]);

  const add = async (to: Customer) => {
    try {
      await client.link(customer.id, to.id, title.trim() || undefined);
      setQ("");
      setTitle("");
      setFound([]);
      setReload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (l: CustomerLink) => {
    try {
      await client.unlink(customer.id, l.id);
      setReload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="qp-cust-links">
      <h3>{customer.kind === "person" ? t("cust.worksAt") : t("cust.peopleHere")}</h3>
      {error && <FormError>{error}</FormError>}
      {links && links.length === 0 && <p className="qp-muted">{t("cust.noLinks")}</p>}
      <ul>
        {(links ?? []).map((l) => {
          const party = customer.kind === "person" ? l.company : l.person;
          return (
            <li key={l.id}>
              <span>
                <b>{party.name}</b>
                {l.title ? ` · ${l.title}` : ""}
              </span>
              <Button tone="ghost" small onClick={() => void remove(l)}>
                {t("cust.unlinkAction")}
              </Button>
            </li>
          );
        })}
      </ul>
      <div className="qp-cust-linkadd">
        <input
          type="search"
          value={q}
          placeholder={other === "company" ? t("cust.findCompany") : t("cust.findPerson")}
          onChange={(e) => setQ(e.target.value)}
        />
        <input
          value={title}
          placeholder={t("cust.linkTitle")}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      {found.length > 0 && (
        <ul className="qp-cust-found">
          {found.map((c) => (
            <li key={c.id}>
              <span>{c.name}</span>
              <Button small onClick={() => void add(c)}>
                {t("cust.addLink")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
