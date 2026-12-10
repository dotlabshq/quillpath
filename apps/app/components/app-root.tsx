"use client";

import type { ReactNode } from "react";
import type { Boot } from "@/lib/boot";
import { AppProvider } from "@/lib/app-state";
import { Shell } from "./shell";
import { ViewTabs } from "./view-tabs";

/** The desk's client side: state, the frame and the view tabs. */
export function AppRoot({ boot, children }: { boot: Boot; children: ReactNode }) {
  return (
    <AppProvider boot={boot}>
      <Shell>
        <div className="qp-main">
          <ViewTabs />
          {children}
        </div>
      </Shell>
    </AppProvider>
  );
}
