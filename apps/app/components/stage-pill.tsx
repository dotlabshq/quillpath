"use client";

import { MenuItem, Popover } from "@baseworks/ui";
import type { Stage } from "@quillpath/core";
import { useApp } from "@/lib/app-state";
import { STAGES, stageLabel } from "@/lib/present";

/** The stage as a coloured word. */
export function StageTag({ stage }: { stage: Stage }) {
  const { t } = useApp();
  return <span className={`qp-stage s-${stage}`}>{stageLabel(t, stage)}</span>;
}

/** The stage pill in a list row; opens a menu to change it. */
export function StagePill({ stage, onChange }: { stage: Stage; onChange: (s: Stage) => void }) {
  const { t } = useApp();
  return (
    // The row behind opens the drawer on click; the menu is not that click.
    <span className="qp-pill-wrap" onClick={(e) => e.stopPropagation()}>
      <Popover
        label={t("col.stage")}
        menuClassName="qp-stage-menu"
        trigger={({ toggle, open }) => (
          <button
            type="button"
            className={`qp-stage qp-pill s-${stage}`}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={t("list.changeStage", { stage: stageLabel(t, stage) })}
            onClick={toggle}
          >
            {stageLabel(t, stage)}
          </button>
        )}
      >
        {(close) =>
          STAGES.map((s) => (
            <MenuItem
              key={s}
              selected={s === stage}
              onClick={() => {
                close();
                if (s !== stage) onChange(s);
              }}
            >
              <i className={`qp-dot s-${s}`} />
              {stageLabel(t, s)}
            </MenuItem>
          ))
        }
      </Popover>
    </span>
  );
}
