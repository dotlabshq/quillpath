// What the server tells the client app when it renders the desk: which
// workspace to open and, in realm mode, the person's orgs for the switcher.
// Shared by server and client code; holds no secret.

export type AuthMode = "dev" | "realm";

/** An org as org-service's GET /orgs lists it (with the person's role). */
export interface OrgSummary {
  id: string;
  slug: string;
  name: string;
  role: "owner" | "admin" | "member" | "viewer";
}

export interface Boot {
  orgId: string;
  /** null with mock data: there is no server identity. */
  authMode: AuthMode | null;
  /** Realm mode: the person's orgs. Otherwise null and the session lists the workspaces. */
  orgs: OrgSummary[] | null;
  /**
   * The api's public origin, for what agents connect to (MCP endpoint, REST base): server
   * env PUBLIC_API_URL, else API_URL with live data, else null and the client uses its own
   * origin (in production the public host routes /v1/* to the api, decision 50).
   */
  apiUrl: string | null;
  /** Realm mode: invitations addressed to the person, waiting to be answered (org-service). */
  invitations?: InvitationSummary[];
  /** Realm mode with customers-service configured: the Customers screen works (decision 74). */
  customers?: boolean;
}

/**
 * Where the signed-in app lives: its own Next server under `/app` (basePath in next.config).
 * `/` is the hosted website (kept privately) or, self-hosted, a redirect to /app; the realm's pages (/auth, /org, /account) and the APIs (/v1)
 * are other services on the same host.
 *
 * Two kinds of path: a route for Next (Link, router.push, usePathname), which Next prefixes
 * with the basePath itself, and a browser URL (returnTo for the realm's pages,
 * location.assign, a redirect's Location), which must carry `/app`.
 */
export const APP_BASE = "/app";
/** A route inside the app for Next: appRoute("/list") is "/list". */
export const appRoute = (p: string) => (p === "" ? "/" : p);
/** A browser URL inside the app: appUrl("/list") is "/app/list"; appUrl("/") is "/app". */
export const appUrl = (p: string) => (p === "/" || p === "" ? APP_BASE : `${APP_BASE}${p}`);
/** The app's home as a browser URL. */
export const APP_HOME = APP_BASE;

/**
 * Browser paths. The sign-in page is auth-service's own, published by the gateway at /auth on
 * this same origin (decision 66); quillpath draws no sign-in screen.
 */
export const loginPath = (returnTo = APP_HOME) =>
  `/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
export const logoutPath = (returnTo = "/") =>
  `/auth/logout?returnTo=${encodeURIComponent(returnTo)}`;
/** Makes `ref` (id or slug) the active org; org's pages return here with `?org=<id>`. */
export const SWITCH_PATH = appUrl("/workspace");
export const switchOrgPath = (ref: string) => `${SWITCH_PATH}?org=${encodeURIComponent(ref)}`;

/**
 * org-service's pages, published by the gateway at /org on this origin (decision 69). quillpath
 * draws none of them; it links with `returnTo`, and the page shows "Back to quillpath". `lang`
 * and `theme` carry the person's choice over (org remembers them in bw_lang / bw_theme).
 */
export type OrgPage = "choose" | "new" | "members" | "invitations" | "settings";
export function orgPagePath(
  page: OrgPage,
  opts: {
    org?: string | undefined;
    returnTo: string;
    lang?: string | undefined;
    theme?: string | undefined;
  },
): string {
  const path =
    page === "choose" || page === "new"
      ? `/org/${page}`
      : `/org/${encodeURIComponent(opts.org ?? "")}/${page}`;
  const q = new URLSearchParams({ returnTo: opts.returnTo });
  if (opts.lang) q.set("lang", opts.lang);
  if (opts.theme) q.set("theme", opts.theme);
  return `${path}?${q}`;
}

/**
 * iam-service's pages, the person's own account, published by the gateway at /account on this
 * origin (decision 71): profile, personal API tokens, sign-in. quillpath draws none of them.
 */
export type AccountPage = "profile" | "tokens" | "keys" | "security";
export function accountPagePath(
  page: AccountPage,
  opts: { returnTo: string; lang?: string | undefined; theme?: string | undefined },
): string {
  const q = new URLSearchParams({ returnTo: opts.returnTo });
  if (opts.lang) q.set("lang", opts.lang);
  if (opts.theme) q.set("theme", opts.theme);
  return `${page === "profile" ? "/account" : `/account/${page}`}?${q}`;
}

export interface InvitationSummary {
  id: string;
  orgName: string;
  role: string;
  invitedBy?: string;
}

/** org-service's page to accept or decline one invitation; it comes back to the switcher. */
export function invitationPath(id: string, opts: { lang?: string | undefined } = {}): string {
  const q = new URLSearchParams({ returnTo: SWITCH_PATH });
  if (opts.lang) q.set("lang", opts.lang);
  return `/org/invitations/${encodeURIComponent(id)}?${q}`;
}

/** Only a relative path on this site; never another origin (auth-service checks too). */
export function safeReturnTo(p: string | null | undefined): string {
  return p && p.startsWith("/") && !p.startsWith("//") && !p.startsWith("/\\") ? p : APP_HOME;
}
