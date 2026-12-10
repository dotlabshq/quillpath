// How records look: colours, ages, timeline wording. Pure functions over the
// adapter's data; no rules about what may change.

import type { Ball, Deal, Stage, Teammate, TimelineEntry } from "@quillpath/core";
import type { MessageKey, Translate } from "./i18n";

export const STAGES: Stage[] = ["new", "talking", "proposal", "won", "lost"];
export const BALLS: Ball[] = ["mine", "theirs", "done"];

/** A stable hue per id, so a company keeps its colour and its place on the desk. */
export function hue(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/** CSS variables for a sheet: colour stripe, yellowing with age, a slight stable tilt. */
export function sheetVars(id: string, days: number, done: boolean): Record<string, string> {
  const h = hue(id);
  return {
    "--h": String(h),
    "--age": String(done ? 0 : Math.min(34, days * 2.5)),
    "--rot": `${((h % 5) - 2) * 0.5}deg`,
    "--dx": `${(h % 9) - 4}px`,
  };
}

export function stageLabel(t: Translate, stage: Stage): string {
  return t(`stage.${stage}` as MessageKey & `stage.${Stage}`);
}

/** Freshness of the last contact: green within 3 days, amber within 10, red after. */
export function freshness(stage: Stage, days: number): "fresh" | "stale" | "cold" | "closed" {
  if (stage === "won" || stage === "lost") return "closed";
  if (days <= 3) return "fresh";
  if (days <= 10) return "stale";
  return "cold";
}

const EDIT_FIELDS = [
  "title",
  "nextStep",
  "value",
  "lastContactAt",
  "companyId",
  "primaryPersonId",
] as const;

/** One line for a timeline event. Interactions carry their own summary. */
export function eventText(
  t: Translate,
  entry: Extract<TimelineEntry, { kind: "event" }>,
  teammates: Teammate[],
): string {
  const { action } = entry.event;
  const before = (entry.event.before ?? {}) as Partial<Deal>;
  const after = (entry.event.after ?? {}) as Partial<Deal>;
  switch (action) {
    case "deal.created":
      return t("tl.created");
    case "deal.follow_up_sent":
      return t("tl.followUp");
    case "deal.ball_changed":
      return after.ball ? t(`tl.ball.${after.ball}`) : t("tl.updated", { fields: "" });
    case "deal.assigned": {
      const name = teammates.find((m) => m.id === after.ownerId)?.name ?? "?";
      return t("tl.assigned", { name });
    }
    case "deal.stage_changed":
      return t("tl.stage", { stage: after.stage ? stageLabel(t, after.stage) : "?" });
    case "deal.contact_logged":
      return t("tl.contact");
    case "deal.confirmed_alive":
      return t("tl.alive");
    case "deal.confirmed":
      return t("tl.confirmed");
    case "deal.archived":
      return t("tl.archived");
    default: {
      const fields = EDIT_FIELDS.filter(
        (f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null),
      ).map((f) => t(`field.${f}`));
      return t("tl.updated", { fields: fields.join(", ") });
    }
  }
}

export function timelineTag(t: Translate, entry: TimelineEntry): string {
  if (entry.kind === "interaction") return t(`tag.${entry.interaction.type}`);
  return entry.actorName ?? t("tag.system");
}

export function initial(name: string | undefined): string {
  return (name?.trim()[0] ?? "?").toLocaleUpperCase();
}
