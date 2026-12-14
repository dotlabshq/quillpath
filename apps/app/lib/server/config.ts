// Server-only settings for the web app. Never imported by client components:
// none of these reach the browser.
//
//   AUTH_MODE            realm (default) or dev (`pnpm dev` sets it), as the api
//   API_URL              the api. On Flect today the platform sets API_SERVICE_URL instead
//                        (calls = ["api"]); either works. Default: realm http://api:3000,
//                        dev http://localhost:4872
//   PUBLIC_API_URL       the api's public origin, shown to people connecting agents
//                        (settings); default API_URL with live data, else the site's own
//   AUTH_SERVICE_URL     realm: auth-service itself (no gateway), for /api/session and /api/token
//   ORG_SERVICE_URL      realm: org-service itself (no gateway); the web lists and creates the
//                        person's orgs at /api/orgs with their token (decision 68)
//   CUSTOMERS_SERVICE_URL  realm, optional: customers-service; the Customers screen. Empty: off
//
// In realm mode an unset service address falls back to the service's name, http://<name>:3000
// (auth, org, customers, api): Flect resolves a scope's services by their flect.toml key
// (RFC-0023) and compose by the service name. An explicit address always wins.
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

/** dev mode: an address only when one is given, as before. */
const explicit = (value: string | undefined) => (value?.trim() ? trim(value.trim()) : undefined);

/**
 * A service's address in realm mode: the explicit value when set, else http://<name>:<port>.
 * Set but empty turns an optional service off (undefined); a required one takes the default.
 */
export function serviceUrl(
  value: string | undefined,
  name: string,
  { optional = false, port = 3000 }: { optional?: boolean; port?: number } = {},
): string | undefined {
  if (value === undefined) return `http://${name}:${port}`;
  if (value.trim() === "") return optional ? undefined : `http://${name}:${port}`;
  return trim(value.trim());
}

export function serverConfig(env: WebEnv = process.env): ServerConfig {
  // Realm unless AUTH_MODE=dev is set, and never dev in production (security review L3).
  const mode = env["AUTH_MODE"] || "realm";
  if (mode !== "dev" && mode !== "realm")
    throw new Error(`AUTH_MODE must be dev or realm, not ${mode}`);
  if (mode === "dev" && env["NODE_ENV"] === "production")
    throw new Error("AUTH_MODE=dev is refused when NODE_ENV=production");
  const realm = mode === "realm";
  const explicitApi = env["API_URL"] || env["API_SERVICE_URL"];
  return {
    mode,
    apiUrl: explicitApi ? trim(explicitApi) : realm ? "http://api:3000" : "http://localhost:4872",
    publicApiUrl: env["PUBLIC_API_URL"] ? trim(env["PUBLIC_API_URL"]) : undefined,
    authServiceUrl: realm
      ? serviceUrl(env["AUTH_SERVICE_URL"], "auth")
      : explicit(env["AUTH_SERVICE_URL"]),
    orgServiceUrl: realm
      ? serviceUrl(env["ORG_SERVICE_URL"], "org")
      : explicit(env["ORG_SERVICE_URL"]),
    customersServiceUrl: realm
      ? serviceUrl(env["CUSTOMERS_SERVICE_URL"], "customers", { optional: true })
      : explicit(env["CUSTOMERS_SERVICE_URL"]),
    devUser: env["QUILLPATH_DEV_USER"] || "usr_dev",
    devOrg: env["QUILLPATH_DEV_ORG"] || "org_dev",
  };
}
