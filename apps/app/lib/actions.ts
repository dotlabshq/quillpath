"use client";

// The writes the screens offer, each with its toast. Desk, list, drawer and
// palette share them, so a gesture and its non-drag equivalent say the same.

import { useMemo } from "react";
import type { Ball, Stage, SuggestionVerb, SuggestionView } from "@quillpath/core";
import { useApp } from "./app-state";
import type { DealEdit } from "./data";
import type { Locale } from "./i18n";
import { stageLabel } from "./present";

/** A sheet dropped on a day becomes a meeting at this hour, this long (decision 77). */
export const MEETING_HOUR = 10;
export const MEETING_MINUTES = 30;

/** What the meeting dialog gives back: a local time, a length and an optional title. */
export interface MeetingDraft {
  at: Date;
  durationMin: number;
  title?: string;
}

/** "Fri 14 Nov 10:00" in the person's language. */
export function meetingLabel(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
}

type DealRef = { id: string; title: string };

export function useDealActions() {
  const { run, t, teammate, session, select, adapter, locale } = useApp();
  const live = adapter.mode === "live";
  const me = session?.user.id;

  return useMemo(() => {
    const name = (d: DealRef) => d.title || t("deal.untitled");
    return {
      moveBall: (d: DealRef, ball: Ball) =>
        run((a) => a.moveBall(d.id, ball), t(`toast.ball.${ball}`, { deal: name(d) }), {
          moves: true,
        }),

      assign: (d: DealRef, userId: string) =>
        run(
          (a) => a.assignOwner(d.id, userId),
          userId === me
            ? t("toast.assignedMe", { deal: name(d) })
            : t("toast.assigned", { deal: name(d), name: teammate(userId)?.name ?? "?" }),
        ),

      setStage: (d: DealRef, stage: Stage) =>
        run(
          (a) => a.updateDeal(d.id, { stage }),
          t("toast.stage", { deal: name(d), stage: stageLabel(t, stage) }),
          { moves: true },
        ),

      edit: (d: DealRef, edit: DealEdit) => run((a) => a.updateDeal(d.id, edit), t("toast.saved")),

      addNote: (d: DealRef, text: string) => run((a) => a.addNote(d.id, text), t("toast.note")),

      logContact: (d: DealRef) =>
        run((a) => a.logContact(d.id), t("toast.spoke", { deal: name(d) })),

      /** A meeting at that time (decision 78); the next step is written and the sheet goes to Theirs. */
      schedule: (d: DealRef, m: MeetingDraft) => {
        const when = meetingLabel(locale, m.at);
        return run(
          (a) =>
            a.scheduleMeeting(d.id, {
              at: m.at.toISOString(),
              durationMin: m.durationMin,
              ...(m.title ? { title: m.title } : {}),
              nextStep: t("meeting.nextStep", { when }),
            }),
          t("toast.scheduled", { deal: name(d), when }),
          { moves: true },
        );
      },

      /** Another time, length or title for a meeting; the next step follows the new time. */
      moveMeeting: (meetingId: string, d: DealRef, m: MeetingDraft) => {
        const when = meetingLabel(locale, m.at);
        return run(
          (a) =>
            a.updateMeeting(meetingId, {
              at: m.at.toISOString(),
              durationMin: m.durationMin,
              ...(m.title ? { title: m.title } : {}),
              nextStep: t("meeting.nextStep", { when }),
            }),
          t("toast.meetingMoved", { deal: name(d), when }),
        );
      },

      cancelMeeting: (meetingId: string, d: DealRef) =>
        run((a) => a.cancelMeeting(meetingId), t("toast.meetingCancelled", { deal: name(d) })),

      create: async (title: string) => {
        const r = await run((a) => a.createDeal({ title }), t("toast.created"));
        if (r?.dealId) select(r.dealId, { focusTitle: true });
        return r;
      },

      suggestion: async (s: SuggestionView, verb: SuggestionVerb, draft?: string) => {
        const deal = s.dealTitle || t("deal.untitled");
        const message =
          verb === "later"
            ? t("toast.later")
            : verb === "accept"
              ? s.type === "follow_up"
                ? live
                  ? t("toast.sentLive", { deal })
                  : t("toast.sent", { deal })
                : s.type === "meeting_brief"
                  ? t("toast.brief")
                  : s.type === "stale_proposal"
                    ? t("toast.alive", { deal })
                    : t("toast.confirmed", { deal })
              : s.type === "stale_proposal"
                ? t("toast.stage", { deal, stage: stageLabel(t, "lost") })
                : s.type === "confirm_deal"
                  ? t("toast.removed", { deal })
                  : t("toast.dismissed");
        const r = await run(
          (a) => a.actOnSuggestion(s.id, verb, draft === undefined ? undefined : { draft }),
          message,
          { moves: verb !== "later" },
        );
        if (r && verb === "accept" && s.type === "meeting_brief" && s.dealId) select(s.dealId);
        return r;
      },
    };
  }, [run, t, teammate, me, select, live, locale]);
}
