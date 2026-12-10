"use client";

// The toast with Undo. @baseworks/ui's Toast takes a message only and the
// frame's closes after 2.6 s; UX.md asks for an Undo action shown 8 to 10 s.
// Same .toast styling, plus the button.

import { useApp } from "@/lib/app-state";

export function UndoToast() {
  const { toast, undoToast, t } = useApp();
  return (
    <div className={"toast qp-toast" + (toast ? " on" : "")} role="status" aria-live="polite">
      {toast && (
        <>
          <span>{toast.message}</span>
          {toast.commandId && (
            <button type="button" onClick={undoToast}>
              {t("toast.undo")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
