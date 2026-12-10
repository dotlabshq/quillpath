"use client";

// Workspace settings: connecting an agent (here), your calendar feed (settings-calendar.tsx)
// and webhooks (settings-webhooks.tsx).
// API keys are the realm's (decision 80): an organization's keys are made, listed and revoked
// on iam's /account/keys, so quillpath shows only where agents connect and what to paste,
// with a placeholder where the key goes. No secret ever passes through this page.

import { useEffect, useState } from "react";
import { Attention, Card, CardBody, PageHead } from "@baseworks/ui";
import { agentEndpoints, curlExample, mcpConfig, type AgentEndpoints } from "@/lib/agent-connect";
import { useApp } from "@/lib/app-state";
import { accountPagePath, appUrl } from "@/lib/boot";
import { CopyBlock } from "./copy-block";
import { CalendarFeed } from "./settings-calendar";
import { Webhooks } from "./settings-webhooks";

/** Shown in place of a key in the snippets. */
const KEY_PLACEHOLDER = "<your-api-key>";

export function Settings() {
  const { t, session } = useApp();
  return (
    <div className="qp-settings">
      <PageHead title={t("settings.title")}>
        {session && t("settings.sub", { name: session.workspace.name })}
      </PageHead>
      <ConnectAgent />
      <CalendarFeed />
      <Webhooks />
    </div>
  );
}

/** The api's public origin from the server, or this site's (read after mount, so SSR matches). */
function useEndpoints(): AgentEndpoints | null {
  const { boot } = useApp();
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  return origin === null ? null : agentEndpoints(boot.apiUrl, origin);
}

function ConnectAgent() {
  const { t, boot, locale } = useApp();
  const endpoints = useEndpoints();
  const keysHref = accountPagePath("keys", { returnTo: appUrl("/settings"), lang: locale });
  return (
    <Card id="keys" title={t("keys.connect")} hint={t("keys.realmHint")}>
      <CardBody>
        {boot.authMode === "realm" ? (
          <Attention
            tone="accent"
            action={t("keys.manage")}
            onAction={() => window.location.assign(keysHref)}
          >
            {t("keys.onAccount")}
          </Attention>
        ) : (
          <Attention tone="accent">{t("keys.needsRealm")}</Attention>
        )}
        {endpoints && (
          <div className="qp-connect">
            <CopyBlock label={t("keys.mcp")} text={endpoints.mcp} />
            <CopyBlock label={t("keys.rest")} text={endpoints.rest} />
            <CopyBlock
              label={t("keys.done.snippet")}
              text={mcpConfig(endpoints.mcp, KEY_PLACEHOLDER)}
            />
            <CopyBlock
              label={t("keys.done.curl")}
              text={curlExample(endpoints.rest, KEY_PLACEHOLDER)}
            />
          </div>
        )}
      </CardBody>
    </Card>
  );
}
