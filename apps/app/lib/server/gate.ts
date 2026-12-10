// Who may see the desk, decided on the server before it renders (live data only).
//
//   dev mode     straight to the desk as the dev user, in QUILLPATH_DEV_ORG
//   realm mode   no session → sign in; signed in without an org → create one
//                (architecture §2); else the org in the qp_org
//                cookie if the person is still in it, or their first org
//
// The person's orgs come from org-service itself (its API, /api/orgs, with the
// person's token): quillpath does not wrap what org already serves (decision 68).

import type { InvitationSummary, OrgSummary } from "../boot";
import type { ServerConfig } from "./config";
import { fetchAccessToken, fetchSession, type Fetch } from "./session";

export type Gate =
  | { kind: "ready"; orgId: string; orgs: OrgSummary[] | null; invitations?: InvitationSummary[] }
  | { kind: "signin" }
  | { kind: "create_org" };

export interface GateInput {
  config: ServerConfig;
  sessionCookie: string | undefined;
  orgCookie: string | undefined;
  fetch?: Fetch;
}

/** org-service's API, as the web reaches it inside the cluster (no gateway, so it names /api). */
export function orgApi(config: ServerConfig, path: string): string {
  if (!config.orgServiceUrl) throw new Error("ORG_SERVICE_URL is required in realm mode");
  return `${config.orgServiceUrl}/api${path}`;
}

/** org's GET /orgs as the person. null when org says the token is no good. */
export async function listOrgs(
  config: ServerConfig,
  token: string,
  f: Fetch = fetch,
): Promise<OrgSummary[] | null> {
  const r = await f(orgApi(config, "/orgs"), {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    cache: "no-store",
  });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error(`org /orgs: HTTP ${r.status}`);
  return ((await r.json()) as { orgs: OrgSummary[] }).orgs;
}

/**
 * org's GET /invitations as the person: what is addressed to them and not answered yet. Never
 * in the way: if org cannot say, the desk shows none.
 */
export async function listMyInvitations(
  config: ServerConfig,
  token: string,
  f: Fetch = fetch,
): Promise<InvitationSummary[]> {
  try {
    const r = await f(orgApi(config, "/invitations"), {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
    });
    if (!r.ok) return [];
    const body = (await r.json()) as {
      invitations?: {
        id: string;
        role: string;
        org_name?: string;
        org_slug?: string;
        invited_by_name?: string;
        invited_by_email?: string;
      }[];
    };
    return (body.invitations ?? []).map((i) => {
      const by = i.invited_by_name ?? i.invited_by_email;
      return {
        id: i.id,
        orgName: i.org_name ?? i.org_slug ?? "?",
        role: i.role,
        ...(by ? { invitedBy: by } : {}),
      };
    });
  } catch {
    return [];
  }
}

/** The cookie's org if the person is in it (by id or slug), else the first. */
export function pickOrg(orgs: OrgSummary[], want: string | undefined): OrgSummary | undefined {
  return orgs.find((o) => o.id === want || o.slug === want) ?? orgs[0];
}

export async function resolveGate(input: GateInput): Promise<Gate> {
  const { config } = input;
  if (config.mode === "dev") return { kind: "ready", orgId: config.devOrg, orgs: null };
  const f = input.fetch ?? fetch;
  const session = await fetchSession(config.authServiceUrl, input.sessionCookie, f);
  if (!session) return { kind: "signin" };
  const token = await fetchAccessToken(config.authServiceUrl, input.sessionCookie, f);
  if (!token) return { kind: "signin" };
  const orgs = await listOrgs(config, token, f);
  if (!orgs) return { kind: "signin" };
  const org = pickOrg(orgs, input.orgCookie);
  if (!org) return { kind: "create_org" };
  const invitations = await listMyInvitations(config, token, f);
  return invitations.length
    ? { kind: "ready", orgId: org.id, orgs, invitations }
    : { kind: "ready", orgId: org.id, orgs };
}
