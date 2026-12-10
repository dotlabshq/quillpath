"use client";

// The detail drawer: the selected deal, every field editable in place. A
// field a person edits is locked against AI overwrite; the provenance line says
// why the stage is what it is, or that a person set it.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Button } from "@baseworks/ui";
import type { Ball, DealDetail, FieldMeta } from "@quillpath/core";
import { useDealActions } from "@/lib/actions";
import { useApp, useQuery } from "@/lib/app-state";
import type { DealEdit } from "@/lib/data";
import { customersClient, type Customer } from "@/lib/customers";
import { googleCalendarHref, icsHref } from "@/lib/calendar";
import { meetingLabel } from "@/lib/actions";
import { MeetingDialog } from "./meeting-dialog";
import { formatDay, formatMoney } from "@/lib/i18n";
import { BALLS, STAGES, eventText, stageLabel, timelineTag } from "@/lib/present";
import { Avatar } from "./avatar";

export function DealDrawer() {
  const { t, adapter, selectedId, select, version } = useApp();
  const detail = useQuery(
    () => (selectedId ? adapter.getDeal(selectedId) : Promise.resolve(null)),
    [adapter, selectedId, version],
  );

  // Escape closes the drawer when nothing else has the key.
  useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = document.activeElement;
      if (e.key !== "Escape" || document.querySelector(".cmdk.on, .brand-menu")) return;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      select(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectedId, select]);

  // As in flect: a click on the page outside the panel closes it. Clicks on controls (a sheet,
  // a row, a button, a field) do their own thing, and a dialog or menu above the page keeps it.
  useEffect(() => {
    if (!selectedId) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (!el || !document.body.contains(el)) return;
      if (
        el.closest(
          ".qp-aside, .qp-modal-scrim, .cmdk, .qp-toast, [role=menu], [role=dialog], [role=listbox]," +
            " button, a, input, select, textarea, label, [role=button], [draggable=true], tr",
        )
      )
        return;
      select(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [selectedId, select]);

  // Nothing picked: no panel at all (the frame's side column is hidden), as in flect.
  if (!selectedId) return null;

  return (
    <aside className="qp-aside open" aria-label={detail.data?.title ?? t("drawer.title")}>
      <div className="qp-drawer">
        <button type="button" className="btn ghost sm qp-close" onClick={() => select(null)}>
          {t("drawer.close")}
        </button>
        {detail.error ? (
          <p className="qp-hint">{t("drawer.gone")}</p>
        ) : detail.data && detail.data.id === selectedId ? (
          <DrawerBody deal={detail.data} />
        ) : (
          <p className="qp-hint">{t("app.loading")}</p>
        )}
      </div>
    </aside>
  );
}

function DrawerBody({ deal }: { deal: DealDetail }) {
  const { t, locale, teammates, focusTitle, notify, boot } = useApp();
  const actions = useDealActions();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const meta = (entityId: string | undefined, field: string): FieldMeta | undefined =>
    deal.fieldMeta.find((m) => m.entityId === entityId && m.field === field);
  const locked = (entityId: string | undefined, field: string) => !!meta(entityId, field)?.locked;
  const stageMeta = meta(deal.id, "stage");
  const edit = (e: DealEdit) => void actions.edit(deal, e);

  useEffect(() => {
    if (focusTitle) {
      titleRef.current?.focus();
      titleRef.current?.select();
    }
  }, [focusTitle, deal.id]);

  return (
    <>
      <div>
        <InlineField
          inputRef={titleRef}
          className="qp-in title"
          label={t("drawer.title")}
          placeholder={t("deal.untitled")}
          value={deal.title}
          onCommit={(v) => edit({ title: v })}
        />
        {boot.customers ? (
          <PartyPicker
            className="qp-in sub"
            kind="person"
            label={t("drawer.contact")}
            placeholder={t("drawer.pickPerson")}
            current={deal.person?.name ?? deal.contactName ?? ""}
            onPick={(c) => edit({ personDirectoryId: c.id })}
            onCreate={(name) =>
              edit(
                deal.person ? { personDirectoryId: null, person: { name } } : { person: { name } },
              )
            }
            onRemove={deal.person ? () => edit({ personDirectoryId: null }) : undefined}
          />
        ) : (
          <InlineField
            className="qp-in sub"
            label={t("drawer.contact")}
            placeholder={t("drawer.contact")}
            value={deal.contactName ?? ""}
            onCommit={(v) => v && edit({ person: { name: v } })}
          />
        )}
      </div>

      <div className="qp-seg" role="group" aria-label={t("drawer.stage")}>
        {STAGES.map((s) => (
          <button
            key={s}
            type="button"
            className={s === deal.stage ? `s-${s}` : undefined}
            aria-pressed={s === deal.stage}
            onClick={() => s !== deal.stage && void actions.setStage(deal, s)}
          >
            {stageLabel(t, s)}
          </button>
        ))}
      </div>

      {deal.ball !== null && (
        <div className="qp-fld">
          <span className="qp-lbl-inline">{t("drawer.ball")}</span>
          <div className="qp-seg" role="group" aria-label={t("drawer.ball")}>
            {BALLS.map((b: Ball) => (
              <button
                key={b}
                type="button"
                className={deal.ball === b ? "on" : undefined}
                aria-pressed={deal.ball === b}
                onClick={() => deal.ball !== b && void actions.moveBall(deal, b)}
              >
                {t(`ball.${b}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      {teammates.length > 1 && (
        <div className="qp-fld">
          <span className="qp-lbl-inline">{t("drawer.owner")}</span>
          <div className="qp-seg" role="group" aria-label={t("drawer.owner")}>
            {teammates.map((m) => (
              <button
                key={m.id}
                type="button"
                className={deal.ownerId === m.id ? "on" : undefined}
                aria-pressed={deal.ownerId === m.id}
                onClick={() => deal.ownerId !== m.id && void actions.assign(deal, m.id)}
              >
                <Avatar id={m.id} name={m.name} size="sm" />
                {m.name.split(" ")[0]}
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="qp-src">
        {stageMeta?.locked ? (
          <>
            <b>{t("drawer.edited")}</b> {t("drawer.editedSub")}
          </>
        ) : stageMeta?.reason ? (
          <>
            <b>{t("drawer.why")}</b> {stageMeta.reason}
            {stageMeta.confidence !== undefined && (
              <small>
                {" "}
                {t("drawer.whySource", {
                  source: stageMeta.sourceRef?.startsWith("int_") ? t("tag.email") : "quillpath",
                  n: Math.round(stageMeta.confidence * 100),
                })}
              </small>
            )}
          </>
        ) : (
          <>
            <b>{t("drawer.edited")}</b> {t("drawer.editedSub")}
          </>
        )}
      </p>

      <div className="qp-fld">
        <Label text={t("drawer.next")} htmlFor="f-next" locked={locked(deal.id, "nextStep")} />
        <InlineField
          id="f-next"
          className="qp-in"
          placeholder={t("drawer.add")}
          value={deal.nextStep ?? ""}
          onCommit={(v) => edit({ nextStep: v || null })}
        />
        <Label text={t("drawer.value")} htmlFor="f-value" locked={locked(deal.id, "value")} />
        <InlineField
          id="f-value"
          className="qp-in num"
          inputMode="numeric"
          placeholder={t("drawer.optional")}
          value={formatMoney(locale, deal.value)}
          onCommit={(v) => {
            const digits = v.replace(/[^\d]/g, "");
            const currency = deal.value?.currency ?? "USD";
            edit({ value: digits ? { minor: Number(digits) * 100, currency } : null });
          }}
        />
      </div>

      <details
        className="qp-co"
        open={detailsOpen}
        onToggle={(e) => setDetailsOpen((e.target as HTMLDetailsElement).open)}
      >
        <summary>{t("drawer.details")}</summary>
        <div className="qp-fld">
          {boot.customers ? (
            <>
              <Label
                text={t("drawer.company")}
                htmlFor="f-company"
                locked={locked(deal.company?.id, "name")}
              />
              <PartyPicker
                id="f-company"
                className="qp-in"
                kind="company"
                label={t("drawer.company")}
                placeholder={t("drawer.pickCompany")}
                current={deal.company?.name ?? ""}
                onPick={(c) => edit({ companyDirectoryId: c.id })}
                onCreate={(name) =>
                  edit(
                    deal.company
                      ? { companyDirectoryId: null, company: { name } }
                      : { company: { name } },
                  )
                }
                onRemove={deal.company ? () => edit({ companyDirectoryId: null }) : undefined}
              />
            </>
          ) : (
            <PartyField
              deal={deal}
              label={t("drawer.company")}
              id="f-company"
              party="company"
              field="name"
              locked={locked}
            />
          )}
          <PartyField
            deal={deal}
            label={t("drawer.email")}
            id="f-email"
            party="person"
            field="email"
            locked={locked}
          />
          <PartyField
            deal={deal}
            label={t("drawer.phone")}
            id="f-phone"
            party="person"
            field="phone"
            locked={locked}
          />
          <PartyField
            deal={deal}
            label={t("drawer.website")}
            id="f-web"
            party="company"
            field="website"
            locked={locked}
          />
          <PartyField
            deal={deal}
            label={t("drawer.taxId")}
            id="f-tax"
            party="company"
            field="taxId"
            placeholder={t("drawer.taxIdHint")}
            locked={locked}
          />
          <PartyField
            deal={deal}
            label={t("drawer.country")}
            id="f-country"
            party="company"
            field="country"
            locked={locked}
          />
          <span className="qp-lbl-inline">{t("drawer.apiId")}</span>
          <div className="qp-api">
            <code>{deal.id}</code>
            <button
              type="button"
              className="qp-link"
              onClick={() =>
                (navigator.clipboard
                  ? navigator.clipboard.writeText(deal.id)
                  : Promise.reject()
                ).then(
                  () => notify(t("toast.copied")),
                  () => notify(t("toast.copyFailed")),
                )
              }
            >
              {t("drawer.copy")}
            </button>
          </div>
        </div>
      </details>

      <NextMeeting deal={deal} />

      <div className="qp-quick">
        <ScheduleMeeting deal={deal} />
        <Button small tone="ghost" onClick={() => void actions.logContact(deal)}>
          {t("drawer.spoke")}
        </Button>
        <Button
          small
          tone="ghost"
          onClick={() => void actions.setStage(deal, "won")}
          disabled={deal.stage === "won"}
        >
          {t("drawer.won")}
        </Button>
        <Button
          small
          tone="ghost"
          onClick={() => void actions.setStage(deal, "lost")}
          disabled={deal.stage === "lost"}
        >
          {t("drawer.lost")}
        </Button>
      </div>

      {deal.brief && (
        <div className="qp-brief">
          <span className="qp-lbl">{t("drawer.brief")}</span>
          {deal.brief.map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </div>
      )}

      <div>
        <span className="qp-lbl">{t("drawer.history")}</span>
        <NoteInput onAdd={(text) => void actions.addNote(deal, text)} />
        <ul className="qp-tl">
          {deal.timeline.map((e) => (
            <li key={e.id}>
              <time dateTime={e.at}>{formatDay(locale, e.at)}</time>
              <span className="qp-tag">{timelineTag(t, e)}</span>
              <span>
                {e.kind === "interaction" ? e.interaction.summary : eventText(t, e, teammates)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function Label({ text, htmlFor, locked }: { text: string; htmlFor: string; locked: boolean }) {
  const { t } = useApp();
  return (
    <label htmlFor={htmlFor}>
      {text}
      {locked && (
        <span className="qp-lock" title={t("drawer.locked")} aria-label={t("drawer.locked")}>
          {" "}
          •
        </span>
      )}
    </label>
  );
}

function PartyField({
  deal,
  label,
  id,
  party,
  field,
  placeholder,
  locked,
}: {
  deal: DealDetail;
  label: string;
  id: string;
  party: "company" | "person";
  field: "name" | "email" | "phone" | "website" | "taxId" | "country";
  placeholder?: string;
  locked: (entityId: string | undefined, field: string) => boolean;
}) {
  const { t } = useApp();
  const actions = useDealActions();
  const record = (party === "company" ? deal.company : deal.person) as
    Record<string, string | undefined> | undefined;
  return (
    <>
      <Label text={label} htmlFor={id} locked={locked(record?.["id"], field)} />
      <InlineField
        id={id}
        className="qp-in"
        placeholder={placeholder ?? t("drawer.add")}
        value={record?.[field] ?? ""}
        onCommit={(v) => {
          if (field === "name" && !v) return;
          void actions.edit(deal, { [party]: { [field]: v || null } });
        }}
      />
    </>
  );
}

/**
 * The deal's next meeting, with "Change" (the meeting dialog) and "Add to calendar" as an .ics
 * file or Google Calendar (decisions 77, 78).
 */
function NextMeeting({ deal }: { deal: DealDetail }) {
  const { t, locale } = useApp();
  const [editing, setEditing] = useState(false);
  const now = Date.now();
  const next = deal.timeline
    .flatMap((e) =>
      e.kind === "interaction" && e.interaction.type === "meeting" ? [e.interaction] : [],
    )
    .filter((i) => Date.parse(i.occurredAt) >= now - 3_600_000)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))[0];
  if (!next) return null;
  const meeting = {
    id: next.id,
    title: deal.companyName ? `${next.summary} · ${deal.companyName}` : next.summary,
    at: next.occurredAt,
    durationMin: next.durationMin ?? 30,
    details: deal.title,
  };
  return (
    <div className="qp-meeting">
      <span>
        <b>{t("drawer.meeting")}</b> {meetingLabel(locale, new Date(next.occurredAt))}{" "}
        <button type="button" className="qp-link" onClick={() => setEditing(true)}>
          {t("drawer.changeMeeting")}
        </button>
      </span>
      <span className="qp-meeting-add">
        {t("drawer.addCalendar")}:{" "}
        <a href={icsHref(meeting)} download={`quillpath-${next.id}.ics`}>
          {t("drawer.ics")}
        </a>
        {" · "}
        <a href={googleCalendarHref(meeting)} target="_blank" rel="noopener noreferrer">
          {t("drawer.google")}
        </a>
      </span>
      {editing && (
        <MeetingDialog
          request={{
            mode: "edit",
            deal,
            meeting: {
              id: next.id,
              at: next.occurredAt,
              durationMin: next.durationMin ?? 30,
              title: next.summary,
            },
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}

/** "Schedule a meeting": the meeting dialog, on the next working day at 10:00. */
function ScheduleMeeting({ deal }: { deal: DealDetail }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const day = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    return d;
  }, []);
  return (
    <>
      <Button small tone="ghost" onClick={() => setOpen(true)}>
        {t("drawer.schedule")}
      </Button>
      {open && (
        <MeetingDialog request={{ mode: "new", deal, day }} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

/**
 * The deal's company or contact, chosen from the contact directory (decision 75): typing
 * searches Customers; picking puts that record on the deal; "Add" makes a new one (written
 * to the directory); the cross takes it off the deal. The record's own fields are edited
 * below the picker or on the Customers screen, not here: changing the text never renames.
 */
function PartyPicker({
  kind,
  label,
  placeholder,
  current,
  onPick,
  onCreate,
  onRemove,
  id,
  className,
}: {
  kind: "company" | "person";
  label: string;
  placeholder: string;
  current: string;
  onPick: (c: Customer) => void;
  onCreate: (name: string) => void;
  onRemove: (() => void) | undefined;
  id?: string;
  className?: string;
}) {
  const { t, session, boot } = useApp();
  const orgId = session?.workspace.id ?? boot.orgId;
  const client = useMemo(() => customersClient(orgId), [orgId]);
  const [q, setQ] = useState(current);
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<Customer[] | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => setQ(current), [current]);

  useEffect(() => {
    const text = q.trim();
    if (!open || !text || text === current) return setFound(null);
    let live = true;
    const timer = setTimeout(() => {
      client
        .page({ q: text, kind, limit: 6 })
        .then((p) => live && (setFound(p.customers), setActive(0)))
        .catch(() => live && setFound([]));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, q, kind, open, current]);

  const text = q.trim();
  const options: { label: string; run: () => void }[] = [
    ...(found ?? []).map((c) => ({ label: c.name, run: () => onPick(c) })),
    ...(text && text !== current && found !== null
      ? [{ label: t("drawer.createParty", { name: text }), run: () => onCreate(text) }]
      : []),
  ];
  const close = () => {
    setOpen(false);
    setQ(current);
  };
  const choose = (i: number) => {
    const o = options[i];
    if (!o) return;
    o.run();
    setOpen(false);
  };

  return (
    <div className="qp-pick">
      <input
        id={id}
        className={className}
        aria-label={label}
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-autocomplete="list"
        placeholder={placeholder}
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onBlur={() => setTimeout(close, 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, options.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(active);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            close();
            e.currentTarget.blur();
          }
        }}
      />
      {onRemove && current && (
        <button
          type="button"
          className="qp-pick-x"
          aria-label={t("drawer.removeParty")}
          title={t("drawer.removeParty")}
          onClick={onRemove}
        >
          ×
        </button>
      )}
      {open && text && text !== current && (
        <ul className="qp-pick-list" role="listbox">
          {found === null && <li className="qp-pick-note">{t("drawer.searching")}</li>}
          {found?.length === 0 && <li className="qp-pick-note">{t("drawer.noMatch")}</li>}
          {options.map((o, i) => (
            <li
              key={o.label + i}
              role="option"
              aria-selected={i === active}
              className={i === active ? "on" : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * An input that saves on blur or Enter, only when the value changed. It is
 * keyed by the stored value, so a save, an undo or another deal resets it.
 */
function InlineField({
  value,
  onCommit,
  label,
  inputRef,
  ...rest
}: {
  value: string;
  onCommit: (v: string) => void;
  label?: string;
  inputRef?: Ref<HTMLInputElement>;
  id?: string;
  className?: string;
  placeholder?: string;
  inputMode?: "numeric";
}) {
  const commit = (el: HTMLInputElement) => {
    const v = el.value.trim();
    if (v !== value) onCommit(v);
  };
  return (
    <input
      key={value}
      ref={inputRef}
      defaultValue={value}
      aria-label={label}
      onBlur={(e) => commit(e.currentTarget)}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
      }}
      {...rest}
    />
  );
}

function NoteInput({ onAdd }: { onAdd: (text: string) => void }) {
  const { t } = useApp();
  const [text, setText] = useState("");
  return (
    <input
      className="qp-note-in"
      type="text"
      value={text}
      placeholder={t("drawer.note")}
      aria-label={t("drawer.noteLabel")}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && text.trim()) {
          onAdd(text.trim());
          setText("");
        }
      }}
    />
  );
}
