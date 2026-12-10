"use client";

// Literal text with a copy button, for secrets, endpoints and config snippets.
// Copy feedback stays next to the text, never in the toast, so a secret is never
// echoed anywhere else.

import { useEffect, useRef, useState } from "react";
import { Button, CodeBox } from "@baseworks/ui";
import { useApp } from "@/lib/app-state";

/** A labelled block of literal text with a copy button; copy failures say so in place. */
export function CopyBlock({
  label,
  text,
  strong,
}: {
  label: string;
  text: string;
  strong?: boolean;
}) {
  const { t } = useApp();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => setState("idle"), [text]);

  const copy = () => {
    const write = navigator.clipboard?.writeText
      ? navigator.clipboard.writeText(text)
      : Promise.reject(new Error("no clipboard"));
    const copied = () => {
      setState("copied");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState("idle"), 2500);
    };
    write.then(copied, () => (legacyCopy(text) ? copied() : setState("failed")));
  };

  return (
    <div className={"qp-copy" + (strong ? " strong" : "")}>
      <div className="qp-copy-head">
        <span className="qp-copy-label">{label}</span>
        <Button small tone="ghost" onClick={copy} aria-label={`${t("copy.action")}: ${label}`}>
          {state === "copied" ? t("copy.done") : t("copy.action")}
        </Button>
      </div>
      <CodeBox>{text}</CodeBox>
      {state === "failed" && <small className="qp-copy-fail">{t("copy.failed")}</small>}
    </div>
  );
}

/**
 * Where the Clipboard API is refused (permissions, embedded browsers), copy through a
 * temporary text area that is removed at once. False if that fails too.
 */
function legacyCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok: boolean;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
