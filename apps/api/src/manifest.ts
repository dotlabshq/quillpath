// quillpath's actions, as org-service keeps them (decision 70). This is the app's
// manifest, not a policy: the api sends it to org at boot and org decides who may
// do what from then on (`POST /api/authz/permissions`). Code asks `can(action)`
// and never names a role.
//
// Each action says what it asks for: the least role, whether it writes (a
// credential limited to `read` cannot), and whether it needs a person (never an
// org's key: invariant 4, nothing reaches a client without a person). An action that
// refuses `agent` and `machine` is for a person themself: an agent working for them
// (a personal token, an MCP sign-in) cannot do it, on REST or MCP. API keys
// are iam's (made on /account/keys, decision 80), so quillpath has no key action.

import type { AppManifest } from "@baseworks/org";

export const APP_NAME = "quillpath";

export const ACTIONS = {
  "records.read": { min_role: "viewer", access: "read" },
  "records.write": { min_role: "member" },
  // Handing in a message from the shared mailbox: it moves the ball as the mailbox, so it is
  // its own action an org can narrow (to its connector's key, say) without touching writes.
  "mail.ingest": { min_role: "member" },
  "suggestion.decide": { min_role: "member", requires: "person", deny_kinds: ["agent", "machine"] },
  "deal.delete": { min_role: "admin" },
  // Undo another actor's command (your own needs only records.write).
  "records.undo_any": { min_role: "admin", requires: "person", deny_kinds: ["agent", "machine"] },
  "webhook.manage": { min_role: "admin", requires: "person", deny_kinds: ["agent", "machine"] },
  "billing.manage": { min_role: "owner", requires: "person", deny_kinds: ["agent", "machine"] },
} as const satisfies AppManifest["actions"];

export type Action = keyof typeof ACTIONS;

/** The manifest org-service gets at boot; `origin` is where quillpath is served. */
export function manifest(origin: string): AppManifest {
  return { name: APP_NAME, origin, actions: ACTIONS };
}
