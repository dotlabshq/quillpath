"use client";

// The list: every deal in scope. Sort by a header, filter by stage tab or text,
// page through with cursors. Stage changes from the pill menu in the row.

import { useEffect, useState } from "react";
import { waitingDays, type DealSortKey, type Stage } from "@quillpath/core";
import { useDealActions } from "@/lib/actions";
import { useApp, useQuery } from "@/lib/app-state";
import { LIST_PAGE_SIZE } from "@/lib/config";
import { daysAgo, formatMoney, type MessageKey } from "@/lib/i18n";
import { STAGES, freshness, stageLabel } from "@/lib/present";
import { Avatar } from "./avatar";
import { StagePill } from "./stage-pill";

const COLUMNS: { key: DealSortKey; label: MessageKey & `col.${string}`; right?: boolean }[] = [
  { key: "title", label: "col.company" },
  { key: "stage", label: "col.stage" },
  { key: "value", label: "col.value", right: true },
  { key: "nextStep", label: "col.next" },
  { key: "lastContact", label: "col.last", right: true },
];

export function DealList() {
  const { t, locale, adapter, scope, version, selectedId, select, teammate } = useApp();
  const actions = useDealActions();
  const [stage, setStage] = useState<Stage | undefined>(undefined);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: DealSortKey; dir: "asc" | "desc" }>({
    key: "stage",
    dir: "asc",
  });
  const [cursor, setCursor] = useState<string | undefined>(undefined);

  // A new filter, sort or scope starts again at the first page.
  useEffect(() => setCursor(undefined), [stage, q, sort, scope]);

  const list = useQuery(
    () =>
      adapter.listDeals({
        scope,
        sort: sort.key,
        dir: sort.dir,
        limit: LIST_PAGE_SIZE,
        ...(stage ? { stage } : {}),
        ...(q ? { q } : {}),
        ...(cursor ? { cursor } : {}),
      }),
    [adapter, scope, stage, q, sort, cursor, version],
  );
  const page = list.data;
  const now = new Date();

  const onSort = (key: DealSortKey) =>
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "value" ? "desc" : "asc" },
    );

  return (
    <section>
      <p className="qp-note">{t("list.note")}</p>
      <div className="qp-tools">
        <div className="qp-tabs" role="group" aria-label={t("col.stage")}>
          {([undefined, ...STAGES] as (Stage | undefined)[]).map((s) => (
            <button
              key={s ?? "all"}
              type="button"
              className="qp-tab"
              aria-pressed={stage === s}
              onClick={() => setStage(s)}
            >
              {s ? stageLabel(t, s) : t("list.all")}
              <em>{page?.stageCounts[s ?? "all"] ?? ""}</em>
            </button>
          ))}
        </div>
        <input
          className="qp-filter"
          type="search"
          value={q}
          placeholder={t("list.filter")}
          aria-label={t("list.filter")}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      <div className="qp-box qp-list">
        {page && page.items.length > 0 ? (
          <>
            <div className="qp-row qp-head">
              {COLUMNS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className={c.right ? "r" : undefined}
                  aria-pressed={sort.key === c.key}
                  onClick={() => onSort(c.key)}
                >
                  {t(c.label)}
                  {sort.key === c.key ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                </button>
              ))}
            </div>
            {page.items.map((d) => {
              const days = d.lastContactAt
                ? waitingDays({ waitingSince: d.lastContactAt }, now)
                : Infinity;
              const owner = teammate(d.ownerId);
              return (
                <div
                  key={d.id}
                  className={"qp-row" + (d.stage === "lost" ? " lost" : "")}
                  role="button"
                  tabIndex={0}
                  aria-selected={d.id === selectedId}
                  onClick={() => select(d.id)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      select(d.id);
                    }
                  }}
                >
                  <div className="qp-nm">
                    <b>{d.title || t("deal.untitled")}</b>
                    <small>
                      {d.ownerId && <Avatar id={d.ownerId} name={owner?.name} size="sm" />}
                      {d.contactName}
                    </small>
                  </div>
                  <StagePill stage={d.stage} onChange={(s) => void actions.setStage(d, s)} />
                  <span className="qp-val num">{formatMoney(locale, d.value) || "—"}</span>
                  <span className="qp-nx">{d.nextStep || "—"}</span>
                  <span className={`qp-last f-${freshness(d.stage, days)}`}>
                    <i />
                    {daysAgo(t, days)}
                  </span>
                </div>
              );
            })}
            {page.total > LIST_PAGE_SIZE && (
              <div className="qp-pager">
                <span>
                  {t("list.range", {
                    from: page.offset + 1,
                    to: page.offset + page.items.length,
                    total: page.total,
                  })}
                </span>
                <div>
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={!page.prevCursor && page.offset === 0}
                    onClick={() => setCursor(page.prevCursor)}
                  >
                    {t("list.prev")}
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={!page.nextCursor}
                    onClick={() => setCursor(page.nextCursor)}
                  >
                    {t("list.next")}
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="qp-empty">{list.loading && !page ? t("app.loading") : t("list.empty")}</p>
        )}
      </div>
    </section>
  );
}
