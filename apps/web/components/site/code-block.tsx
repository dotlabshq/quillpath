"use client";

// A command or config snippet with a copy button. The feedback stays on the button.

import { useEffect, useRef, useState } from "react";

export function CodeBlock({ text, label }: { text: string; label?: string | undefined }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    const done = (s: "copied" | "failed") => {
      setState(s);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState("idle"), 2000);
    };
    (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"))).then(
      () => done("copied"),
      () => done("failed"),
    );
  };
  return (
    <div className="site-code">
      <div className="site-code-head">
        <span>{label ?? ""}</span>
        <button type="button" onClick={copy} aria-live="polite">
          {state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : "Copy"}
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}
