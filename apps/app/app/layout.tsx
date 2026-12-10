// The app, served by its own Next server under /app (basePath): the desk, the list, customers
// and settings. The hosted website at / is kept privately; self-hosting redirects / to /app. With live data the server decides first who may
// see the app (lib/server/gate.ts): sign in, create an org, or open the active org. With mock
// data there is no gate.

import type { Metadata } from "next";
import type { ReactNode } from "react";
import { fontVars } from "@/lib/fonts";
import { themeInitScript } from "@baseworks/ui";
import "@baseworks/ui/styles.css";
import "./quillpath.css";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppRoot } from "@/components/app-root";
import { SWITCH_PATH, loginPath, orgPagePath, type Boot } from "@/lib/boot";
import { DATA_MODE, MOCK_WORKSPACE } from "@/lib/data";
import { serverConfig } from "@/lib/server/config";
import { resolveGate } from "@/lib/server/gate";
import { outside } from "@/lib/server/outside";
import { ORG_COOKIE, SESSION_COOKIE } from "@/lib/server/session";

export const metadata: Metadata = {
  title: "quillpath",
  description: "Whose turn is it? Every piece of client work in one of three piles.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning style={fontVars}>
      <head>
        {/* Restores a chosen theme before the first paint; with none stored, the OS decides. */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript("qp") }} />
      </head>
      <body>
        <Gate>{children}</Gate>
      </body>
    </html>
  );
}

async function Gate({ children }: { children: ReactNode }) {
  // PUBLIC_API_URL is read without serverConfig(), which needs AUTH_MODE only live.
  const publicApiUrl = process.env["PUBLIC_API_URL"]?.replace(/\/+$/, "") || null;
  let boot: Boot = { orgId: MOCK_WORKSPACE, authMode: null, orgs: null, apiUrl: publicApiUrl };
  if (DATA_MODE === "live") {
    const config = serverConfig();
    const jar = await cookies();
    const gate = await resolveGate({
      config,
      sessionCookie: jar.get(SESSION_COOKIE)?.value,
      orgCookie: jar.get(ORG_COOKIE)?.value,
    });
    if (gate.kind === "signin") redirect(await outside(loginPath()));
    // No org yet: org-service's page lists invitations and creates one, then comes back here.
    if (gate.kind === "create_org")
      redirect(await outside(orgPagePath("choose", { returnTo: SWITCH_PATH })));
    boot = {
      orgId: gate.orgId,
      authMode: config.mode,
      orgs: gate.orgs,
      apiUrl: config.publicApiUrl ?? config.apiUrl,
      customers: config.mode === "realm" && Boolean(config.customersServiceUrl),
      ...(gate.invitations ? { invitations: gate.invitations } : {}),
    };
  }
  return <AppRoot boot={boot}>{children}</AppRoot>;
}
