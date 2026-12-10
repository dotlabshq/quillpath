// Renders the website copy's inline markup (markup.ts) as elements.

import type { ReactNode } from "react";
import { tokenize } from "./markup";

export function rich(text: string): ReactNode[] {
  return tokenize(text).map((t, i) => {
    if (t.kind === "code") return <code key={i}>{t.text}</code>;
    if (t.kind === "bold") return <b key={i}>{t.text}</b>;
    if (t.kind === "link")
      return (
        <a
          key={i}
          href={t.href}
          {...(/^https?:/.test(t.href) ? { rel: "noopener noreferrer" } : {})}
        >
          {t.text}
        </a>
      );
    return t.text;
  });
}
