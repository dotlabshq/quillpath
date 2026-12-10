// The public website: no sign-in, rendered at build time. The app is at /app (apps/app).

import type { Metadata } from "next";
import type { ReactNode } from "react";
import { fontVars } from "@/lib/fonts";
import { themeInitScript } from "@baseworks/ui";
import "@baseworks/ui/styles.css";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";
import { siteCopy } from "@/lib/site";
import "./site.css";

const c = siteCopy().meta;

export const metadata: Metadata = {
  title: { default: c.title, template: "%s · quillpath" },
  description: c.description,
};

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning style={fontVars}>
      <head>
        {/* The theme the app stored (same key), before the first paint; else the OS decides. */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript("qp") }} />
      </head>
      <body>
        <div className="site">
          <SiteHeader />
          <main id="main">{children}</main>
          <SiteFooter />
        </div>
      </body>
    </html>
  );
}
