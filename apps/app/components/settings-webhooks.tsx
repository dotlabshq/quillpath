"use client";

// Settings → Webhooks: the org's outgoing webhooks. An admin adds one (URL,
// description, which events), sees its signing secret once, turns it off and
// on, sends a test, edits, deletes, and looks at recent deliveries. Webhook
// changes cannot be undone, so the toasts have no Undo. The secret lives only
// in the dialog's state and goes when the dialog closes (never stored, logged
// or toasted). The api decides who may manage webhooks; the role check here
// only picks the message, and `forbidden` is handled the same way.

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  Attention,
  Button,
  Card,
  CardBody,
  CodeBox,
  ConfirmDialog,
  Field,
  FormError,
  Pill,
  Switch,
  type ConfirmRequest,
  type PillTone,
} from "@baseworks/ui";
import type { Webhook, WebhookDelivery } from "@quillpath/core";
import { useApp, useQuery } from "@/lib/app-state";
import { AdapterError, type CreatedWebhook, type WebhookEdit } from "@/lib/data";
import { relativeTime, type MessageKey, type Translate } from "@/lib/i18n";
import { CopyBlock, errorText } from "./copy-block";

/** The event families offered as filters, in the order shown. */
const FAMILIES = [
  "deal",
  "company",
  "person",
  "interaction",
  "suggestion",
  "field",
  "webhook",
] as const;
type Family = (typeof FAMILIES)[number];
const FAMILY_PATTERNS: string[] = FAMILIES.map((f) => `${f}.*`);

const familyOf = (pattern: string): Family | null => {
  const f = pattern.endsWith(".*") ? pattern.slice(0, -2) : "";
  return (FAMILIES as readonly string[]).includes(f) ? (f as Family) : null;
};

const familyLabel = (t: Translate, f: Family) =>
  t(`hooks.family.${f}` as MessageKey & `hooks.family.${string}`);

/** "All events", or the families (and any exact actions set over the API) by name. */
function filterSummary(t: Translate, events: string[]): string {
  if (events.length === 0 || events.includes("*")) return t("hooks.allEvents");
  return events
    .map((e) => {
      const f = familyOf(e);
      return f ? familyLabel(t, f) : e;
    })
    .join(", ");
}

const SIGNATURE_HEADER = 'Quillpath-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>';

export function Webhooks() {
  const { t, locale, adapter, session, version, notify } = useApp();
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Webhook | "new" | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const isAdmin = session?.workspace.role === "admin";
  const refresh = () => setReload((r) => r + 1);

  const hooks = useQuery(
    () => (isAdmin ? adapter.listWebhooks() : Promise.resolve([] as Webhook[])),
    [adapter, isAdmin, version, reload],
  );
  const code = hooks.error instanceof AdapterError ? hooks.error.code : null;
  const refused = !isAdmin || code === "forbidden";
  const rows = [...(hooks.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  /** A write from a row: refresh, a toast without Undo, or the error as a toast. */
  const act = async (write: () => Promise<unknown>, done: string) => {
    try {
      await write();
      notify(done);
    } catch (e) {
      notify(t("app.error", { message: errorText(e) }));
    }
    refresh();
  };

  const askDelete = (h: Webhook) =>
    setConfirm({
      title: t("hooks.confirm.title"),
      intro: t("hooks.confirm.intro", { url: h.url }),
      losses: [t("hooks.confirm.loss")],
      confirmLabel: t("hooks.confirm.action"),
      onConfirm: async () => {
        try {
          await adapter.deleteWebhook(h.id);
        } catch (e) {
          // Not found: deleted elsewhere already; the refresh shows it.
          if (!(e instanceof AdapterError && e.code === "not_found")) throw e;
        }
        refresh();
        notify(t("hooks.deleted"));
      },
    });

  let body;
  if (!session || (hooks.loading && !hooks.data && !hooks.error))
    body = (
      <CardBody>
        <span className="cell-sub">{t("app.loading")}</span>
      </CardBody>
    );
  else if (refused)
    body = (
      <CardBody>
        <Attention>
          {isAdmin ? t("hooks.forbidden") : t("hooks.notAdmin", { name: session.workspace.name })}
        </Attention>
      </CardBody>
    );
  else if (code === "unavailable")
    body = (
      <CardBody>
        <Attention tone="warn">{t("hooks.unavailable")}</Attention>
      </CardBody>
    );
  else if (hooks.error)
    body = (
      <CardBody>
        <Attention tone="warn">
          {t("hooks.loadError", { message: errorText(hooks.error) })}
        </Attention>
      </CardBody>
    );
  else if (rows.length === 0)
    body = (
      <CardBody>
        <span className="cell-sub">{t("hooks.empty")}</span>
      </CardBody>
    );
  else
    body = (
      <ul className="qp-hooks">
        {rows.map((h) => (
          <HookRow
            key={h.id}
            hook={h}
            locale={locale}
            reload={reload}
            onToggle={(on) =>
              act(
                () => adapter.updateWebhook(h.id, { enabled: on }),
                on ? t("hooks.turnedOn") : t("hooks.turnedOff"),
              )
            }
            onPing={() => act(() => adapter.pingWebhook(h.id), t("hooks.testQueued"))}
            onEdit={() => setEditing(h)}
            onDelete={() => askDelete(h)}
          />
        ))}
      </ul>
    );

  return (
    <>
      <Card
        id="webhooks"
        title={t("hooks.title")}
        hint={t("hooks.hint")}
        actions={
          session && !refused && code !== "unavailable" ? (
            <Button small onClick={() => setEditing("new")}>
              {t("hooks.new")}
            </Button>
          ) : undefined
        }
      >
        {body}
      </Card>
      {editing && (
        <WebhookDialog
          hook={editing === "new" ? null : editing}
          onSaved={(saved) => {
            refresh();
            if (saved === "edited") notify(t("hooks.saved"));
          }}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}

function statusOf(t: Translate, h: Webhook): { tone: PillTone; label: string } {
  if (h.status === "active") return { tone: "ok", label: t("hooks.status.on") };
  if (h.disabledReason === "failures") return { tone: "crit", label: t("hooks.status.failures") };
  return { tone: "off", label: t("hooks.status.off") };
}

function HookRow({
  hook: h,
  locale,
  reload,
  onToggle,
  onPing,
  onEdit,
  onDelete,
}: {
  hook: Webhook;
  locale: "en" | "tr";
  reload: number;
  onToggle: (on: boolean) => Promise<void>;
  onPing: () => Promise<void>;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const status = statusOf(t, h);
  const on = h.status === "active";
  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };

  return (
    <li className="qp-hook">
      <div className="qp-hook-main">
        <div className="qp-hook-url mono">{h.url}</div>
        {h.description && <div className="qp-hook-desc">{h.description}</div>}
        <div className="qp-hook-meta">
          <Pill tone={status.tone}>{status.label}</Pill>
          <span>{filterSummary(t, h.events)}</span>
          {h.failureCount > 0 && (
            <span className="qp-hook-fail">{t("hooks.failures", { n: h.failureCount })}</span>
          )}
          <span title={h.lastDeliveryAt}>
            {h.lastDeliveryAt
              ? t("hooks.lastDelivery", { when: relativeTime(locale, h.lastDeliveryAt) })
              : t("hooks.noDelivery")}
          </span>
        </div>
      </div>
      <div className="qp-hook-acts">
        <span className="qp-hook-switch" title={t("hooks.toggleLabel", { url: h.url })}>
          <Switch
            checked={on}
            disabled={busy}
            label={t("hooks.enabled")}
            onChange={(next) => run(() => onToggle(next))}
          />
        </span>
        <Button small tone="ghost" disabled={busy || !on} onClick={() => run(onPing)}>
          {t("hooks.test")}
        </Button>
        <Button small tone="ghost" onClick={onEdit}>
          {t("hooks.edit")}
        </Button>
        <Button small tone="ghost" onClick={onDelete}>
          {t("hooks.delete")}
        </Button>
      </div>
      <details
        className="qp-hook-deliveries"
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary>{t("hooks.deliveries")}</summary>
        {open && <Deliveries id={h.id} locale={locale} reload={reload} />}
      </details>
    </li>
  );
}

function Deliveries({ id, locale, reload }: { id: string; locale: "en" | "tr"; reload: number }) {
  const { t, adapter, version } = useApp();
  const list = useQuery(
    () => adapter.listWebhookDeliveries(id, 20),
    [adapter, id, version, reload],
  );
  if (list.loading && !list.data) return <p className="cell-sub">{t("app.loading")}</p>;
  if (list.error)
    return <p className="cell-sub">{t("app.error", { message: errorText(list.error) })}</p>;
  if (!list.data?.length) return <p className="cell-sub">{t("hooks.noDeliveries")}</p>;
  return (
    <ul className="qp-deliveries">
      {list.data.map((d: WebhookDelivery) => (
        <li key={d.id}>
          <span className="qp-dl-time" title={d.createdAt}>
            {relativeTime(locale, d.createdAt)}
          </span>
          <span className="mono">{d.eventId === null ? t("hooks.ping") : d.action}</span>
          <span className="cell-sub">{t("hooks.attempt", { n: d.attempt })}</span>
          <Pill tone={d.status === "ok" ? "ok" : "crit"}>
            {d.status === "ok" ? t("hooks.ok") : t("hooks.failed")}
            {d.httpStatus !== undefined ? ` · ${d.httpStatus}` : ""}
          </Pill>
          <span className="cell-sub">{t("hooks.ms", { n: d.durationMs })}</span>
          {d.error && <span className="qp-dl-error">{d.error}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * New or edit. After creating, the dialog shows the signing secret once and how to
 * verify; it is unmounted on close, so the secret goes with it.
 */
function WebhookDialog({
  hook,
  onSaved,
  onClose,
}: {
  hook: Webhook | null;
  onSaved: (kind: "created" | "edited") => void;
  onClose: () => void;
}) {
  const { t, adapter } = useApp();
  const id = useId();
  const initialAll = !hook || hook.events.length === 0 || hook.events.includes("*");
  const [url, setUrl] = useState(hook?.url ?? "");
  const [description, setDescription] = useState(hook?.description ?? "");
  const [all, setAll] = useState(initialAll);
  // Families, plus any exact actions the webhook already has (set over the API), kept as is.
  const extras = (hook?.events ?? []).filter((e) => e !== "*" && !familyOf(e));
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(initialAll ? [] : (hook?.events ?? [])),
  );
  const [busy, setBusy] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedWebhook | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => urlRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (created) doneRef.current?.focus();
  }, [created]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const toggle = (pattern: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(pattern);
      else next.delete(pattern);
      return next;
    });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setUrlError(null);
    setError(null);
    const target = url.trim();
    if (!target) {
      setUrlError(t("hooks.form.urlRequired"));
      return;
    }
    const events = all ? [] : [...FAMILY_PATTERNS, ...extras].filter((p) => picked.has(p));
    if (!all && events.length === 0) {
      setError(t("hooks.form.pickOne"));
      return;
    }
    const desc = description.trim();
    setBusy(true);
    try {
      if (hook) {
        // An emptied description is cleared (null); one that was never set stays unset.
        const edit: WebhookEdit = { url: target, events };
        if (desc) edit.description = desc;
        else if (hook.description) edit.description = null;
        await adapter.updateWebhook(hook.id, edit);
        onSaved("edited");
        onClose();
      } else {
        setCreated(
          await adapter.createWebhook({
            url: target,
            events,
            ...(desc ? { description: desc } : {}),
          }),
        );
        onSaved("created");
      }
    } catch (err) {
      const urlIssue =
        err instanceof AdapterError ? err.issues.find((i) => i.path === "url") : undefined;
      if (urlIssue) setUrlError(urlIssue.message);
      else setError(t("hooks.form.failed", { message: errorText(err) }));
    } finally {
      setBusy(false);
    }
  };

  const titleId = `${id}-title`;
  const title = created
    ? t("hooks.done.title")
    : hook
      ? t("hooks.form.editTitle")
      : t("hooks.form.newTitle");
  return (
    // A click on the backdrop closes the form, never the shown secret: that needs the button.
    <div className="dialog-wrap" onMouseDown={() => !busy && !created && onClose()}>
      <div
        className="dialog qp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="dialog-head qp-dialog-head">
          <h3 id={titleId}>{title}</h3>
        </div>
        {created ? (
          <>
            <div className="dialog-body">
              <Attention tone="warn">{t("hooks.done.warn")}</Attention>
              <CopyBlock label={t("hooks.done.secret")} text={created.secret} strong />
              <div>
                <div className="qp-copy-label">{t("hooks.done.verify")}</div>
                <p className="qp-verify">{t("hooks.done.verifyText")}</p>
                <CodeBox>{SIGNATURE_HEADER}</CodeBox>
              </div>
            </div>
            <div className="dialog-foot">
              <button type="button" className="btn" ref={doneRef} onClick={onClose}>
                {t("hooks.done.close")}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <div className="dialog-body">
              <Field
                label={t("hooks.form.url")}
                htmlFor={`${id}-url`}
                hint={t("hooks.form.urlHint")}
              >
                <input
                  id={`${id}-url`}
                  ref={urlRef}
                  type="url"
                  inputMode="url"
                  maxLength={2048}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://"
                  value={url}
                  disabled={busy}
                  aria-invalid={urlError ? true : undefined}
                  aria-describedby={urlError ? `${id}-url-error` : undefined}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </Field>
              {urlError && (
                <div id={`${id}-url-error`} className="form-error qp-field-error">
                  {urlError}
                </div>
              )}
              <Field
                label={t("hooks.form.description")}
                htmlFor={`${id}-desc`}
                hint={t("hooks.form.descriptionHint")}
              >
                <input
                  id={`${id}-desc`}
                  type="text"
                  maxLength={200}
                  autoComplete="off"
                  value={description}
                  disabled={busy}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
              <fieldset className="qp-scope-choice" disabled={busy}>
                <legend>{t("hooks.form.events")}</legend>
                <label className="qp-scope-opt">
                  <input
                    type="radio"
                    name={`${id}-filter`}
                    checked={all}
                    onChange={() => setAll(true)}
                  />
                  <span>
                    <b>{t("hooks.form.all")}</b>
                  </span>
                </label>
                <label className="qp-scope-opt">
                  <input
                    type="radio"
                    name={`${id}-filter`}
                    checked={!all}
                    onChange={() => setAll(false)}
                  />
                  <span>
                    <b>{t("hooks.form.some")}</b>
                  </span>
                </label>
                {!all && (
                  <div className="qp-families">
                    {FAMILIES.map((f) => (
                      <label key={f} className="qp-family">
                        <input
                          type="checkbox"
                          checked={picked.has(`${f}.*`)}
                          onChange={(e) => toggle(`${f}.*`, e.target.checked)}
                        />
                        <span>
                          {familyLabel(t, f)} <small className="mono">{f}.*</small>
                        </span>
                      </label>
                    ))}
                    {extras.map((p) => (
                      <label key={p} className="qp-family">
                        <input
                          type="checkbox"
                          checked={picked.has(p)}
                          onChange={(e) => toggle(p, e.target.checked)}
                        />
                        <span>
                          <span className="mono">{p}</span> <small>{t("hooks.form.other")}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
              <FormError>{error}</FormError>
            </div>
            <div className="dialog-foot">
              <Button tone="ghost" onClick={onClose} disabled={busy}>
                {t("hooks.form.cancel")}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy
                  ? t("hooks.form.saving")
                  : hook
                    ? t("hooks.form.save")
                    : t("hooks.form.create")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
