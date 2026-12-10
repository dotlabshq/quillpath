// Dev mode and tests only: there is no org-service, so the manifest is applied
// here the way org applies it (decision 70). Realm mode never uses this; the
// permission set comes from org. Refused with NODE_ENV=production, as dev mode is.

import type { OrgClient } from "@baseworks/org";
import { ACTIONS, APP_NAME } from "../manifest.ts";
import type { OrgRole, Scope } from "../principal.ts";

const RANK: Record<OrgRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

export interface DevCredential {
  /** `token`: a person's key or an MCP sign-in, which org-service reads as an `agent`. */
  kind: "session" | "token" | "org_key";
  scopes: readonly Scope[];
}

export function devPermissionSet(
  orgId: string,
  role: OrgRole,
  credential: DevCredential,
): Awaited<ReturnType<OrgClient["permissions"]>> {
  if (process.env["NODE_ENV"] === "production")
    throw new Error("Dev permissions are refused when NODE_ENV=production");
  const permissions = Object.entries(ACTIONS)
    .filter(([, spec]) => {
      if (RANK[role] < RANK[spec.min_role]) return false;
      const access = "access" in spec ? spec.access : "write";
      if (!credential.scopes.includes(access)) return false;
      const requires = "requires" in spec ? spec.requires : undefined;
      if (requires === "person" && credential.kind === "org_key") return false;
      const deny: readonly string[] = "deny_kinds" in spec ? spec.deny_kinds : [];
      if (deny.includes("agent") && credential.kind === "token") return false;
      if (deny.includes("machine") && credential.kind === "org_key") return false;
      return true;
    })
    .map(([action]) => action);
  return { app: APP_NAME, scope_id: orgId, role, permissions };
}
