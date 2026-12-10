import type { CSSProperties } from "react";
import { siteCopy } from "@/lib/site";
import { hue } from "@/lib/site/hue";

/** The hero's picture: a still desk drawn with the app's own sheet shapes. Decorative. */
export function DeskIllustration() {
  const d = siteCopy().home.desk;
  return (
    <figure className="site-desk" aria-label={d.label}>
      <div className="site-desk-piles">
        {d.piles.map((p) => (
          <div key={p.name} className="site-pile">
            <div className="site-pile-h">
              <b>{p.name}</b>
              <em>{p.sheets.length}</em>
              <span>{p.note}</span>
            </div>
            <div className="site-stack">
              {p.sheets.map(([name, days, state], i) => {
                const h = hue(name);
                const style = {
                  "--h": String(h),
                  "--rot": `${((h % 5) - 2) * 0.6}deg`,
                  "--dx": `${(h % 9) - 4}px`,
                  "--age": state === "done" ? "0" : String(Math.max(0, 28 - i * 9)),
                } as CSSProperties;
                return (
                  <div key={name} className={`site-sheet ${state}`} style={style}>
                    <i />
                    <span>{name}</span>
                    <small>{days}</small>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="site-desk-today">
        <span className="dot" />
        <span className="txt">{d.today}</span>
        <span className="acts">
          {d.todayActions.map((a, i) => (
            <span key={a} className={i === 0 ? "pri" : ""}>
              {a}
            </span>
          ))}
        </span>
      </div>
    </figure>
  );
}
