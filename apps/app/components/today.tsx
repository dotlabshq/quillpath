"use client";

// The Today strip: at most five suggestions, each one tap. A follow-up can show
// and edit its draft; every suggestion can show its evidence.

import { useState, type CSSProperties } from "react";
import type { SuggestionType, SuggestionView } from "@quillpath/core";
import { Button } from "@baseworks/ui";
import { useDealActions } from "@/lib/actions";
import { useApp, useQuery } from "@/lib/app-state";
import type { MessageKey } from "@/lib/i18n";

const DOT: Record<SuggestionType, string> = {
  follow_up: "var(--accent)",
  meeting_brief: "var(--ok)",
  stale_proposal: "var(--warn)",
  question: "var(--warn)",
  confirm_deal: "var(--qp-talking)",
};

const ACCEPT = {
  follow_up: "sug.follow_up.accept",
  meeting_brief: "sug.meeting_brief.accept",
  stale_proposal: "sug.stale_proposal.accept",
  confirm_deal: "sug.confirm_deal.accept",
  question: "sug.question.accept",
} as const satisfies Record<SuggestionType, MessageKey>;

const REJECT: Partial<
  Record<
    SuggestionType,
    "sug.stale_proposal.reject" | "sug.confirm_deal.reject" | "sug.question.reject"
  >
> = {
  stale_proposal: "sug.stale_proposal.reject",
  confirm_deal: "sug.confirm_deal.reject",
  question: "sug.question.reject",
};

export function Today() {
  const { t, adapter, version } = useApp();
  const list = useQuery(() => adapter.listSuggestions(), [adapter, version]);
  const items = list.data ?? [];
  return (
    <section aria-labelledby="today-h">
      <div className="qp-sec-h">
        <h2 id="today-h">{t("today.title")}</h2>
        <span>
          {items.length === 1
            ? t("today.sub.one")
            : items.length
              ? t("today.sub", { n: items.length, m: Math.max(1, Math.round(items.length * 0.4)) })
              : ""}
        </span>
      </div>
      <ul className="qp-box qp-sugs">
        {items.length === 0 && !list.loading ? (
          <li className="qp-alldone">
            <b>{t("today.empty")}</b> {t("today.emptySub")}
          </li>
        ) : (
          items.map((s) => <SuggestionRow key={s.id} s={s} />)
        )}
      </ul>
    </section>
  );
}

function SuggestionRow({ s }: { s: SuggestionView }) {
  const { t } = useApp();
  const actions = useDealActions();
  const [draftOpen, setDraftOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const [draft, setDraft] = useState(s.payload.draft ?? "");
  const reject = REJECT[s.type];

  return (
    <li className="qp-sug" style={{ "--c": DOT[s.type] } as CSSProperties}>
      <span className="qp-sdot" />
      <div className="qp-stext">
        <b>{s.dealTitle || t("deal.untitled")}</b> · {s.payload.summary}
        {s.payload.draft !== undefined && (
          <button type="button" className="qp-link" onClick={() => setDraftOpen((v) => !v)}>
            {draftOpen ? t("sug.hideDraft") : t("sug.showDraft")}
          </button>
        )}
        {s.evidence.length > 0 && (
          <button
            type="button"
            className="qp-link"
            aria-expanded={whyOpen}
            onClick={() => setWhyOpen((v) => !v)}
          >
            {t("sug.why")}
          </button>
        )}
      </div>
      <div className="qp-sacts">
        <Button
          small
          onClick={() =>
            void actions.suggestion(
              s,
              "accept",
              draft !== (s.payload.draft ?? "") ? draft : undefined,
            )
          }
        >
          {t(ACCEPT[s.type])}
        </Button>
        {reject && (
          <Button small tone="ghost" onClick={() => void actions.suggestion(s, "reject")}>
            {t(reject)}
          </Button>
        )}
        <Button small tone="ghost" onClick={() => void actions.suggestion(s, "later")}>
          {t("sug.later")}
        </Button>
      </div>
      {whyOpen && (
        <ul className="qp-evidence">
          {s.evidence.map((e, i) => (
            <li key={i}>{e.label}</li>
          ))}
        </ul>
      )}
      {draftOpen && (
        <textarea
          className="qp-draft"
          aria-label={t("sug.draft")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
    </li>
  );
}
