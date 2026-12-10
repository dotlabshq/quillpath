// The session lives in auth-service; the web only asks.
// Inside the cluster there is no gateway, so the web names auth's API mount: /api
// (auth-service 2.0, baseworks ADR 0003 §4).
// The cookie (oidc_session) is auth's, HttpOnly and signed by auth; the web
// never decodes it. Server side, it forwards only that cookie to auth's
// /session and /token. The access token is used only server side, in the
// Authorization header of api calls, and never handed to the browser.

export const SESSION_COOKIE = "oidc_session";
/** The active org: a preference, not a right. The api checks membership on every call. */
export const ORG_COOKIE = "qp_org";

export interface AuthSession {
  is_authenticated: true;
  subject: string;
  email: string;
  name: string;
  issuer: string;
  expires_at: number;
  user_id?: string;
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

function need(authServiceUrl: string | undefined): string {
  if (!authServiceUrl) throw new Error("AUTH_SERVICE_URL is required in realm mode");
  return authServiceUrl;
}

/** auth's /api/session for this cookie; null when signed out or expired. */
export async function fetchSession(
  authServiceUrl: string | undefined,
  cookie: string | undefined,
  f: Fetch = fetch,
): Promise<AuthSession | null> {
  if (!cookie) return null;
  const r = await f(`${need(authServiceUrl)}/api/session`, {
    headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    cache: "no-store",
  });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error(`auth /session: HTTP ${r.status}`);
  const s = (await r.json()) as AuthSession | { is_authenticated: false };
  return s.is_authenticated ? s : null;
}

/** A short-lived token for the api (aud = the realm), minted by auth's /api/token from the cookie. */
export async function fetchAccessToken(
  authServiceUrl: string | undefined,
  cookie: string | undefined,
  f: Fetch = fetch,
): Promise<string | null> {
  if (!cookie) return null;
  const r = await f(`${need(authServiceUrl)}/api/token`, {
    headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    cache: "no-store",
  });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error(`auth /token: HTTP ${r.status}`);
  return ((await r.json()) as { token: string }).token;
}
