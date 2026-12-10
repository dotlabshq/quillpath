"use client";

// The meeting dialog (decision 78): opened when a sheet is dropped on a day, from the drawer's
// "Schedule a meeting", or to change a meeting. Date, time, length and title, in the person's
// own time zone; the day the sheet was dropped on and 10:00 for 30 minutes are filled in.

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button, FormError } from "@baseworks/ui";
import { MEETING_HOUR, MEETING_MINUTES, useDealActions, type MeetingDraft } from "@/lib/actions";
import { useApp } from "@/lib/app-state";

const LENGTHS = [15, 30, 45, 60, 90, 120];

const pad = (n: number) => String(n).padStart(2, "0");
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** A local date and time from the two inputs; null when either is empty or malformed. */
export function localTime(date: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const at = new Date(+d[1]!, +d[2]! - 1, +d[3]!, +t[1]!, +t[2]!);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** A day at the default hour (10:00). */
export function atDefaultHour(day: Date): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), MEETING_HOUR, 0);
}

export type MeetingDialogRequest =
  | { mode: "new"; deal: { id: string; title: string }; day: Date }
  | {
      mode: "edit";
      deal: { id: string; title: string };
      meeting: { id: string; at: string; durationMin: number; title: string };
    };

export function MeetingDialog({
  request,
  onClose,
}: {
  request: MeetingDialogRequest;
  onClose: () => void;
}) {
  const { t } = useApp();
  const actions = useDealActions();
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  const start = request.mode === "edit" ? new Date(request.meeting.at) : atDefaultHour(request.day);
  const [date, setDate] = useState(dateValue(start));
  const [time, setTime] = useState(timeValue(start));
  const [length, setLength] = useState(
    request.mode === "edit" ? request.meeting.durationMin : MEETING_MINUTES,
  );
  const [title, setTitle] = useState(request.mode === "edit" ? request.meeting.title : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const deal = request.deal;
  const dealName = deal.title || t("deal.untitled");

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const at = localTime(date, time);
    if (!at) return setError(t("meeting.invalid"));
    const draft: MeetingDraft = {
      at,
      durationMin: length,
      ...(title.trim() ? { title: title.trim() } : {}),
    };
    setBusy(true);
    const ok =
      request.mode === "edit"
        ? await actions.moveMeeting(request.meeting.id, deal, draft)
        : await actions.schedule(deal, draft);
    setBusy(false);
    if (ok !== undefined) onClose();
  };

  // On the body: inside the drawer, a transformed ancestor would trap `position: fixed`.
  return createPortal(
    <div className="qp-modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="qp-modal" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`}>
        <h3 id={`${id}-h`}>
          {request.mode === "edit" ? t("meeting.dialogEdit") : t("meeting.dialogNew")}
          <small>{dealName}</small>
        </h3>
        <form onSubmit={(e) => void submit(e)}>
          {error && <FormError>{error}</FormError>}
          <div className="qp-modal-row">
            <label>
              <span>{t("meeting.date")}</span>
              <input
                ref={first}
                type="date"
                value={date}
                required
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              <span>{t("meeting.time")}</span>
              <input
                type="time"
                value={time}
                step={300}
                required
                onChange={(e) => setTime(e.target.value)}
              />
            </label>
            <label>
              <span>{t("meeting.length")}</span>
              <select value={length} onChange={(e) => setLength(Number(e.target.value))}>
                {[...new Set([...LENGTHS, length])]
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <option key={n} value={n}>
                      {t("meeting.minutes", { n })}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <label>
            <span>{t("meeting.title")}</span>
            <input
              value={title}
              maxLength={200}
              placeholder={t("meeting.titleHint", { deal: dealName })}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="qp-modal-foot">
            {request.mode === "edit" && (
              <Button
                small
                tone="danger"
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const ok = await actions.cancelMeeting(request.meeting.id, deal);
                  setBusy(false);
                  if (ok !== undefined) onClose();
                }}
              >
                {t("meeting.cancelMeeting")}
              </Button>
            )}
            <span className="qp-grow" />
            <Button small tone="ghost" type="button" onClick={onClose}>
              {t("meeting.close")}
            </Button>
            <Button small type="submit" disabled={busy}>
              {request.mode === "edit" ? t("meeting.save") : t("meeting.schedule")}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
