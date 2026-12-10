// Who the caller is, as the web app's `Session` and MCP's `whoami` show it.
// Built from the principal and core's teammates; no business rules.

import type { ServiceContext, Services, Teammate, Workspace } from "@quillpath/core";
import { teammateRole, type Principal, type Scope } from "./principal.ts";

export interface SessionView {
  /** `user.role` and `workspace.role`: the quillpath role (admin, member, read_only). */
  user: Teammate;
  workspace: Workspace;
  workspaces: Workspace[];
  /** `principal.role`: the organization's role (org-service), which the quillpath role comes from. */
  principal: Pick<Principal, "actor" | "actorType" | "role" | "scopes" | "via"> & {
    scopes: Scope[];
    /** What org-service says the caller may do here (decision 70). */
    permissions: string[];
  };
}

/**
 * `memberCount` counts the teammates the caller can know: every member for a person's sign-in,
 * the members deals reference for an API key (decision 59).
 */
export async function sessionOf(
  p: Principal,
  services: Services,
  workspaceName: string | undefined,
): Promise<SessionView> {
  const ctx: ServiceContext = { orgId: p.orgId, actor: { id: p.actor, type: p.actorType } };
  const team = await services.listTeammates(ctx);
  const role = teammateRole(p.role);
  const me = p.person
    ? (team.find((t) => t.id === p.person) ?? (await services.getTeammate(ctx, p.person)))
    : null;
  const user: Teammate = me ?? { id: p.actor, name: p.person ?? "API key", role };
  const workspace: Workspace = {
    id: p.orgId,
    name: workspaceName ?? p.orgId,
    memberCount: team.length,
    role,
  };
  return {
    user,
    workspace,
    workspaces: [workspace],
    principal: {
      actor: p.actor,
      actorType: p.actorType,
      role: p.role,
      scopes: p.scopes,
      via: p.via,
      permissions: [...p.permissions.permissions],
    },
  };
}
