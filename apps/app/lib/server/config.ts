// Server-only settings for the web app. Never imported by client components:
// none of these reach the browser.
//
//   AUTH_MODE            realm (default) or dev (`pnpm dev` sets it), as the api
//   API_URL              the api, default http://localhost:4872. On Flect the platform
//                        sets API_SERVICE_URL instead (calls = ["api"]); either works
//   PUBLIC_API_URL       the api's public origin, shown to people connecting agents
//                        (settings); default API_URL with live data, else the site's own
//   AUTH_SERVICE_URL     realm: auth-service itself (no gateway), for /api/session and /api/token
//   ORG_SERVICE_URL      realm: org-service itself (no gateway); the web lists and creates the
//                        person's orgs at /api/orgs with their token (decision 68)
//   QUILLPATH_DEV_USER   dev: X-Dev-User the proxy sends, default usr_dev
//   QUILLPATH_DEV_ORG    dev: X-Org-Id the proxy sends, default org_dev

import type { AuthMode } from "../boot";

export interface ServerConfig {
  mode: AuthMode;
  apiUrl: string;
  /** PUBLIC_API_URL, trimmed; undefined when unset. */
  publicApiUrl: string | undefined;
  authServiceUrl: string | undefined;
  orgServiceUrl: string | undefined;
  /** realm: customers-service itself; the Customers screen reaches it through /api/customers. */
  customersServiceUrl: string | undefined;
  devUser: string;
  devOrg: string;
}

export type WebEnv = Partial<Record<string, string | undefined>>;

const trim = (url: string) => url.replace(/\/+$/, "");

export function serverConfig(env: WebEnv = process.env): ServerConfig {
  // Realm unless AUTH_MODE=dev is set, and never dev in production (security review L3).
  const mode = env["AUTH_MODE"] || "realm";
  if (mode !== "dev" && mode !== "realm")
    throw new Error(`AUTH_MODE must be dev or realm, not ${mode}`);
  if (mode === "dev" && env["NODE_ENV"] === "production")
    throw new Error("AUTH_MODE=dev is refused when NODE_ENV=production");
  return {
    mode,
    apiUrl: trim(env["API_URL"] || env["API_SERVICE_URL"] || "http://localhost:4872"),
    publicApiUrl: env["PUBLIC_API_URL"] ? trim(env["PUBLIC_API_URL"]) : undefined,
    authServiceUrl: env["AUTH_SERVICE_URL"] ? trim(env["AUTH_SERVICE_URL"]) : undefined,
    orgServiceUrl: env["ORG_SERVICE_URL"] ? trim(env["ORG_SERVICE_URL"]) : undefined,
    customersServiceUrl: env["CUSTOMERS_SERVICE_URL"]
      ? trim(env["CUSTOMERS_SERVICE_URL"])
      : undefined,
    devUser: env["QUILLPATH_DEV_USER"] || "usr_dev",
    devOrg: env["QUILLPATH_DEV_ORG"] || "org_dev",
  };
}
