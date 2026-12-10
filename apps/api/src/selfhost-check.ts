// Self-host warnings at start (security review L8). The self-host compose passes the realm's
// settings to the api as SELFHOST_*, so the api can say when a public address still runs the
// out-of-the-box development settings. Warnings, not refusals: a private network on plain http
// is a fair setup.

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function selfHostWarnings(env: Record<string, string | undefined>): string[] {
  const origin = env["APP_PUBLIC_URL"];
  if (!origin || (!env["SELFHOST_REALM_NODE_ENV"] && !env["SELFHOST_AUTH_DEV_MODE"])) return [];
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return [];
  }
  if (LOCAL.has(url.hostname)) return [];
  const out: string[] = [];
  if (url.protocol !== "https:")
    out.push(`${origin} is served over plain http; put a TLS proxy in front and use https`);
  if (env["SELFHOST_REALM_NODE_ENV"] !== "production")
    out.push(`${origin} is not localhost but REALM_NODE_ENV is not production`);
  if (env["SELFHOST_AUTH_DEV_MODE"] === "1")
    out.push(
      `${origin} signs in with the built-in single-account form (AUTH_DEV_MODE=1); use an OIDC provider`,
    );
  return out;
}
