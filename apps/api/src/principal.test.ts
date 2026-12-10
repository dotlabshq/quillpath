import { describe, expect, it } from "vitest";
import { devPermissionSet, type DevCredential } from "./auth/dev-permissions.ts";
import { ACTIONS } from "./manifest.ts";
import { authorize, normaliseScopes, type OrgRole, type Principal } from "./principal.ts";

// What org-service decides is tested in baseworks; here the dev stand-in applies the same
// manifest, and authorize() only reads the set it is given (decision 70).
const who = (
  role: OrgRole,
  credential: DevCredential = { kind: "session", scopes: ["read", "write"] },
): Principal => ({
  actor: credential.kind === "org_key" ? "tok_x" : "usr_x",
  actorType: credential.kind === "session" ? "user" : "api_key",
  orgId: "org_x",
  role,
  scopes: [...credential.scopes],
  person: credential.kind === "org_key" ? null : "usr_x",
  via: credential.kind === "session" ? "jwt" : credential.kind === "token" ? "token" : "org_key",
  permissions: devPermissionSet("org_x", role, credential),
});

describe("permissions", () => {
  it("authorize only reads org's set: no set entry, no action", () => {
    const p = who("owner");
    expect(authorize(p, "billing.manage").ok).toBe(true);
    expect(
      authorize({ ...p, permissions: { ...p.permissions, permissions: [] } }, "records.read"),
    ).toEqual({
      ok: false,
      message: "This needs the records.read permission, which you do not have here",
    });
  });

  it("the manifest's roles: viewers read, members write, admin and owner actions need them", () => {
    expect(authorize(who("viewer"), "records.read").ok).toBe(true);
    expect(authorize(who("viewer"), "records.write").ok).toBe(false);
    expect(authorize(who("member"), "records.write").ok).toBe(true);
    expect(authorize(who("member"), "deal.delete").ok).toBe(false);
    expect(authorize(who("admin"), "deal.delete").ok).toBe(true);
    expect(authorize(who("admin"), "billing.manage").ok).toBe(false);
    expect(authorize(who("owner"), "billing.manage").ok).toBe(true);
  });

  it("a read credential cannot write; keys and agents never decide, manage webhooks or bill", () => {
    const readKey: DevCredential = { kind: "token", scopes: ["read"] };
    expect(authorize(who("owner", readKey), "records.read").ok).toBe(true);
    expect(authorize(who("owner", readKey), "records.write").ok).toBe(false);
    const orgKey: DevCredential = { kind: "org_key", scopes: ["read", "write"] };
    expect(authorize(who("member", orgKey), "records.write").ok).toBe(true);
    expect(authorize(who("member", orgKey), "suggestion.decide").ok).toBe(false);
    const token: DevCredential = { kind: "token", scopes: ["read", "write"] };
    expect(authorize(who("owner", token), "records.write").ok).toBe(true);
    // M1 (security review 2026-11-14): an agent working for a person is refused these.
    expect(authorize(who("admin", token), "webhook.manage").ok).toBe(false);
    expect(authorize(who("member", token), "suggestion.decide").ok).toBe(false);
    expect(authorize(who("owner", token), "billing.manage").ok).toBe(false);
    expect(authorize(who("owner", orgKey), "webhook.manage").ok).toBe(false);
  });

  it("every action the code checks is in the manifest", () => {
    expect(Object.keys(ACTIONS).sort()).toEqual([
      "billing.manage",
      "deal.delete",
      "mail.ingest",
      "records.read",
      "records.undo_any",
      "records.write",
      "suggestion.decide",
      "webhook.manage",
    ]);
  });

  it("write implies read; other scopes are ignored", () => {
    expect(normaliseScopes(["write"])).toEqual(["read", "write"]);
    expect(normaliseScopes(["read", "admin"])).toEqual(["read"]);
    expect(normaliseScopes([])).toEqual([]);
  });
});
