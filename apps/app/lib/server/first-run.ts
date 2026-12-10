// The org switcher (realm mode): checks the org against org-service's own API
// (/api/orgs) as the person and keeps the chosen org in the qp_org cookie, which
// is a preference only: the api checks membership on every call. Creating,
// choosing and joining orgs are org-service's pages (decision 69).
//
// Redirects are relative: behind a proxy, `new URL(path, req.url)` could point
// the browser at an internal address.

import type { ServerConfig } from "./config";
import { listOrgs } from "./gate";
import { ORG_COOKIE, fetchAccessToken, type Fetch } from "./session";
import { APP_HOME, loginPath } from "../boot";

export interface FirstRunDeps {
  config: ServerConfig;
  sessionCookie: string | undefined;
  fetch?: Fetch;
  secure?: boolean;
}

export function seeOther(path: string, orgCookie?: { value: string; secure: boolean }): Response {
  const headers = new Headers({ Location: path, "cache-control": "no-store" });
  if (orgCookie)
    headers.append(
      "Set-Cookie",
      `${ORG_COOKIE}=${encodeURIComponent(orgCookie.value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${orgCookie.secure ? "; Secure" : ""}`,
    );
  return new Response(null, { status: 303, headers });
}

/** GET /app/workspace?org=<id or slug>: switches the active org if the person is in it. */
export async function switchOrg(ref: string, deps: FirstRunDeps): Promise<Response> {
  if (deps.config.mode !== "realm") return seeOther(APP_HOME);
  const f = deps.fetch ?? fetch;
  const token = await fetchAccessToken(deps.config.authServiceUrl, deps.sessionCookie, f);
  if (!token) return seeOther(loginPath());
  const orgs = await listOrgs(deps.config, token, f);
  if (!orgs) return seeOther(loginPath());
  const org = orgs.find((o) => o.id === ref || o.slug === ref);
  return org
    ? seeOther(APP_HOME, { value: org.id, secure: deps.secure ?? false })
    : seeOther(APP_HOME);
}
