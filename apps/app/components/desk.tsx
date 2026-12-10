"use client";

// The desk: three piles of sheets. Drag a sheet to another pile (whose turn), onto a
// day in the day strip (the meeting dialog opens on that day, decision 78) or onto a
// teammate (owner). Native HTML drag and drop works with a mouse; on
// touch, a tap opens the drawer, where the same moves are buttons.

import { useMemo, useState, type CSSProperties, type DragEvent } from "react";
import { waitingDays, type Ball, type DealSummary } from "@quillpath/core";
import { useDealActions } from "@/lib/actions";
import { useApp, useQuery } from "@/lib/app-state";
import { OLD_AFTER_DAYS, PILE_VISIBLE } from "@/lib/config";
import { BALLS, sheetVars } from "@/lib/present";
import { Avatar } from "./avatar";
import { MeetingDialog, type MeetingDialogRequest } from "./meeting-dialog";

const DRAG_TYPE = "application/x-quillpath-deal";

export function Desk() {
  const app = useApp();
  const { t, adapter, scope, version, teammates, session, locale, select } = app;
  const actions = useDealActions();
  const desk = useQuery(() => adapter.getDesk(scope), [adapter, scope, version]);
  const [expanded, setExpanded] = useState<Ball | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<DealSummary | null>(null);
  const [planning, setPlanning] = useState<MeetingDialogRequest | null>(null);
  const now = new Date();
  const team = teammates.length > 1;
  // The day strip: today and the six days after it, in the person's own time zone.
  const days = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, []);
  const meetings = useQuery(() => {
    const end = new Date(days[6]!);
    end.setDate(end.getDate() + 1);
    return adapter.listMeetings(days[0]!.toISOString(), end.toISOString());
  }, [adapter, version, days]);

  const dropProps = (target: string, onDrop: (d: DealSummary) => void) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragging) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (over !== target) setOver(target);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) setOver(null);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(null);
      if (dragging) onDrop(dragging);
      setDragging(null);
    },
  });

  if (desk.error)
    return <p className="qp-empty">{t("app.error", { message: String(desk.error) })}</p>;
  const piles = desk.data?.piles;

  return (
    <section aria-labelledby="desk-hint">
      <p className="qp-note" id="desk-hint">
        {team ? t("desk.hintTeam") : t("desk.hint")}
      </p>
      <div className="qp-desk">
        {BALLS.map((ball) => {
          const all = piles?.[ball] ?? [];
          const shown = expanded === ball ? all : all.slice(0, PILE_VISIBLE);
          const rest = all.length - shown.length;
          const oldest = all[0] ? waitingDays(all[0], now) : 0;
          const title =
            ball === "mine" && scope === "team" && team ? t("pile.ours") : t(`pile.${ball}`);
          const note =
            ball === "done"
              ? t("pile.doneNote")
              : all.length
                ? oldest
                  ? t("pile.oldest", { n: oldest })
                  : t("pile.allToday")
                : "";
          return (
            <div
              key={ball}
              className={`qp-pile ${ball}` + (over === ball ? " over" : "")}
              data-pile={ball}
              {...dropProps(ball, (d) => {
                if (d.ball !== ball) void actions.moveBall(d, ball);
              })}
            >
              <div className="qp-pile-h">
                <b>
                  {title}
                  <em>{all.length}</em>
                </b>
                <span>{note}</span>
              </div>
              {all.length === 0 ? (
                <p className="qp-pile-empty">
                  {desk.loading && !piles
                    ? t("app.loading")
                    : ball === "mine"
                      ? t("pile.emptyMine")
                      : ball === "theirs"
                        ? t("pile.emptyTheirs")
                        : t("pile.emptyDone")}
                </p>
              ) : (
                <div className="qp-stack">
                  {shown.map((d) => (
                    <Sheet
                      key={d.id}
                      deal={d}
                      ball={ball}
                      days={waitingDays(d, now)}
                      showOwner={scope === "team" && team}
                      onDragStart={() => setDragging(d)}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                    />
                  ))}
                  {rest > 0 && (
                    <button
                      type="button"
                      className="qp-more"
                      style={{ height: Math.min(64, 16 + rest * 6) }}
                      onClick={() => setExpanded(ball)}
                    >
                      <span>{t("pile.more", { n: rest })}</span>
                    </button>
                  )}
                </div>
              )}
              {expanded === ball && all.length > PILE_VISIBLE && (
                <button type="button" className="qp-link" onClick={() => setExpanded(null)}>
                  {t("pile.collapse")}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="qp-days" aria-label={t("days.label")}>
        {days.map((day, i) => {
          const key = `day:${i}`;
          const label = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(day);
          const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(
            day,
          );
          const own = (meetings.data ?? []).filter((m) => {
            const at = new Date(m.at);
            return (
              at.getFullYear() === day.getFullYear() &&
              at.getMonth() === day.getMonth() &&
              at.getDate() === day.getDate()
            );
          });
          return (
            <div
              key={key}
              className={"qp-day" + (over === key ? " over" : "") + (i === 0 ? " today" : "")}
              aria-label={t("days.dropLabel", { day: `${label} ${date}` })}
              {...dropProps(key, (d) => setPlanning({ mode: "new", deal: d, day }))}
            >
              <b>
                {label}
                <em>{date}</em>
              </b>
              {own.length ? (
                own.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="qp-meet"
                    style={sheetVars(m.dealId, 0, true) as CSSProperties}
                    title={m.title}
                    onClick={() => select(m.dealId)}
                  >
                    <i />
                    <span>
                      {new Intl.DateTimeFormat(locale, {
                        hour: "2-digit",
                        minute: "2-digit",
                      }).format(new Date(m.at))}{" "}
                      {m.dealTitle || t("deal.untitled")}
                    </span>
                  </button>
                ))
              ) : (
                <small>{t("days.drop")}</small>
              )}
            </div>
          );
        })}
      </div>

      {planning && <MeetingDialog request={planning} onClose={() => setPlanning(null)} />}

      {team && desk.data && (
        <div className="qp-team">
          <span>{t("team.delegate")}</span>
          {desk.data.teammates.map(({ teammate, mineCount }) => (
            <span
              key={teammate.id}
              className={"qp-member" + (over === teammate.id ? " over" : "")}
              aria-label={t("team.dropLabel", { name: teammate.name })}
              {...dropProps(teammate.id, (d) => {
                if (d.ownerId !== teammate.id) void actions.assign(d, teammate.id);
              })}
            >
              <Avatar id={teammate.id} name={teammate.name} />
              {teammate.name.split(" ")[0]}
              {teammate.id === session?.user.id ? ` ${t("team.you")}` : ""}
              <em>{mineCount}</em>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function Sheet({
  deal,
  ball,
  days,
  showOwner,
  onDragStart,
  onDragEnd,
}: {
  deal: DealSummary;
  ball: Ball;
  days: number;
  showOwner: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { t, select, selectedId, justMoved, teammate } = useApp();
  const done = ball === "done";
  const owner = teammate(deal.ownerId);
  const title = deal.title || t("deal.untitled");
  return (
    <button
      type="button"
      className={
        "qp-sheet" +
        (!done && days > OLD_AFTER_DAYS ? " old" : "") +
        (justMoved === deal.id ? " drop" : "")
      }
      draggable
      aria-pressed={selectedId === deal.id}
      aria-label={t("sheet.label", { deal: title, pile: t(`pile.${ball}`), n: days })}
      title={deal.nextStep}
      style={sheetVars(deal.id, days, done) as CSSProperties}
      onClick={() => select(deal.id)}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, deal.id);
        e.dataTransfer.setData("text/plain", title);
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      <i />
      <span>{title}</span>
      <small>
        {done ? "✓" : days ? t("sheet.days", { n: days }) : t("sheet.new")}
        {showOwner && deal.ownerId && <Avatar id={deal.ownerId} name={owner?.name} size="sm" />}
      </small>
    </button>
  );
}
