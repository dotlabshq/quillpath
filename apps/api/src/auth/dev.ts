// Dev mode (AUTH_MODE=dev): no realm. The caller picks a fixed dev user with
// `X-Dev-User` and an org with `X-Org-Id`; scopes can be narrowed with
// `X-Dev-Scopes: read` to act like a read-only key. Every org has the same dev
// team. Refused when NODE_ENV=production (see `authFromEnv`).
// API keys are the realm's (iam, decision 80): dev mode takes none.

import { listDirectory, type Teammate } from "@quillpath/core";
import { normaliseScopes, teammateRole, type Authenticator, type OrgRole } from "../principal.ts";
import { devPermissionSet } from "./dev-permissions.ts";

export const DEV_ORG = "org_dev";

export const DEV_TEAM: readonly { id: string; name: string; email: string; role: OrgRole }[] = [
  { id: "usr_dev", name: "Dev Owner", email: "owner@dev.quillpath.test", role: "owner" },
  { id: "usr_dev_member", name: "Dev Member", email: "member@dev.quillpath.test", role: "member" },
  { id: "usr_dev_viewer", name: "Dev Viewer", email: "viewer@dev.quillpath.test", role: "viewer" },
];

const ORG_REF = /^[A-Za-z0-9_-]{1,64}$/;

export function devAuthenticator(): Authenticator {
  const teammates: Teammate[] = DEV_TEAM.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    role: teammateRole(m.role),
  }));
  const directory = listDirectory(async () => teammates);
  return async (c) => {
    if ((c.req.header("Authorization") ?? "").trim())
      return {
        ok: false,
        status: 401,
        code: "unauthenticated",
        message: "Dev mode takes no tokens; API keys are the realm's (iam)",
      };
    const userId = c.req.header("X-Dev-User") ?? DEV_TEAM[0]!.id;
    const member = DEV_TEAM.find((m) => m.id === userId);
    if (!member)
      return {
        ok: false,
        status: 401,
        code: "unauthenticated",
        message: `Unknown dev user ${userId}; use one of ${DEV_TEAM.map((m) => m.id).join(", ")}`,
      };
    const orgId = c.req.header("X-Org-Id") ?? DEV_ORG;
    if (!ORG_REF.test(orgId))
      return { ok: false, status: 400, code: "invalid", message: "X-Org-Id is not a valid org id" };
    const scopeHeader = c.req.header("X-Dev-Scopes");
    const scopes = normaliseScopes(scopeHeader ? scopeHeader.split(/[\s,]+/) : ["write"]);
    return {
      ok: true,
      principal: {
        actor: member.id,
        actorType: "user",
        orgId,
        role: member.role,
        scopes,
        person: member.id,
        via: "dev",
        permissions: devPermissionSet(orgId, member.role, { kind: "session", scopes }),
      },
      directory,
      workspaceName: `Dev workspace (${orgId})`,
    };
  };
}
