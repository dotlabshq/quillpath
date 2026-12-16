// org-service's admission call (org-service 0.20): before an invitation, a member add, a role
// change or a new organization, org asks the product whether the plan allows it. Members and
// invitations live in org-service; how many seats a plan has is the product's. The hosted
// product answers through an extension (its `before` hooks `invite`, `add_member`,
// `change_role` and `create_org`); with none, or with no verifier, everything is admitted:
// self-hosting has no limits.
//
//   POST /_/admission   internal only (not under /v1, never exposed): org-service's own token,
//                       not a person's, so it stays outside the api's authentication.
//
//   ADMISSION_AUDIENCE   the audience org-service asks auth for (default quillpath-api)
//   ADMISSION_CALLERS    the service names that may ask (default org-service)
//
// org-service treats only a 402 whose body says `error: "limit_reached"` as a refusal; any other
// answer (401, 404, 500, no answer) lets the action through.

import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Hono } from "hono";
import type { Extensions } from "@baseworks/extensions";
import {
  ADMISSION_ACTIONS,
  admissionGuard,
  type AdmissionAction,
  type ExtensionServices,
} from "./extensions.ts";
import type { AppEnv } from "./principal.ts";

export { ADMISSION_ACTIONS, type AdmissionAction };
type Role = "owner" | "admin" | "member" | "viewer";
const ROLES: readonly string[] = ["owner", "admin", "member", "viewer"];

/** The body org-service sends (its `lib/admission.ts`). */
export interface Admission {
  action: AdmissionAction;
  /** null for `create_org`: there is none yet. */
  org_id: string | null;
  /** The role asked for. */
  role: Role;
  /** The role already held and counted in `usage`: the member's, or a pending invitation's. */
  from_role: Role | null;
  actor: { user_id: string; actor?: string };
  /** The owner of longest standing (for `create_org`, who creates it) and the orgs they own, oldest first. */
  owner: { user_id: string; org_ids: string[] } | null;
  /** Before the change; null for `create_org`. */
  usage: { members: Record<Role, number>; invitations: Record<Role, number> } | null;
}

export interface AdmissionVerifier {
  keys: JWTVerifyGetKey;
  issuer?: string;
  audience: string;
  callers: string[];
}

/** The verifier for the realm's service tokens; null without AUTH_JWKS_URI (dev, self-host without a realm). */
export function admissionVerifierFromEnv(
  env: Record<string, string | undefined>,
): AdmissionVerifier | null {
  const jwks = env["AUTH_JWKS_URI"];
  if (!jwks) return null;
  const issuer = env["AUTH_ISSUER"] || env["APP_PUBLIC_URL"];
  return {
    keys: createRemoteJWKSet(new URL(jwks)),
    ...(issuer ? { issuer } : {}),
    audience: env["ADMISSION_AUDIENCE"] || "quillpath-api",
    callers: (env["ADMISSION_CALLERS"] || "org-service")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

function counts(v: unknown): Record<Role, number> {
  const out: Record<Role, number> = { owner: 0, admin: 0, member: 0, viewer: 0 };
  for (const [k, n] of Object.entries(obj(v)))
    if (ROLES.includes(k) && Number.isInteger(n) && (n as number) >= 0)
      out[k as Role] = n as number;
  return out;
}

/** The admission body, checked; null when it is not one. */
export function parseAdmission(v: unknown): Admission | null {
  const b = obj(v);
  const actor = obj(b["actor"]);
  const owner = b["owner"] && typeof b["owner"] === "object" ? obj(b["owner"]) : null;
  if (!ADMISSION_ACTIONS.includes(b["action"] as AdmissionAction)) return null;
  if (!ROLES.includes(b["role"] as string)) return null;
  if (typeof actor["user_id"] !== "string") return null;
  if (b["action"] !== "create_org" && typeof b["org_id"] !== "string") return null;
  if (owner && (typeof owner["user_id"] !== "string" || !Array.isArray(owner["org_ids"])))
    return null;
  const usage = b["usage"] && typeof b["usage"] === "object" ? obj(b["usage"]) : null;
  const from = b["from_role"];
  return {
    action: b["action"] as AdmissionAction,
    org_id: typeof b["org_id"] === "string" ? b["org_id"] : null,
    role: b["role"] as Role,
    from_role: typeof from === "string" && ROLES.includes(from) ? (from as Role) : null,
    actor: {
      user_id: actor["user_id"],
      ...(typeof actor["actor"] === "string" ? { actor: actor["actor"] } : {}),
    },
    owner: owner
      ? {
          user_id: owner["user_id"] as string,
          org_ids: (owner["org_ids"] as unknown[]).filter(
            (x): x is string => typeof x === "string",
          ),
        }
      : null,
    usage: usage
      ? { members: counts(usage["members"]), invitations: counts(usage["invitations"]) }
      : null,
  };
}

export function mountAdmission(
  app: Hono<AppEnv>,
  extensions: Extensions<ExtensionServices> | undefined,
  verifier: AdmissionVerifier | null | undefined,
): void {
  app.post("/_/admission", async (c) => {
    // No realm verifier: nobody can be checked, so the route is not there (org then goes on).
    if (!verifier) return c.json({ error: "not_found" }, 404);
    const token = (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    let sub: string;
    try {
      const { payload } = await jwtVerify(token, verifier.keys, {
        audience: verifier.audience,
        ...(verifier.issuer ? { issuer: verifier.issuer } : {}),
        algorithms: ["ES256"],
      });
      sub = String(payload.sub ?? "");
    } catch (err) {
      // org-service lets the action through on a 401: say why here, or a wrong audience or issuer
      // would quietly turn every limit off. The reason only (jose's code), never the token.
      const why = (err as { code?: string }).code ?? (err as Error).name;
      console.warn(`api: admission token refused (${why}); org-service lets the action through`);
      return c.json(
        { error: "unauthenticated", message: "A service token from auth is needed" },
        401,
      );
    }
    if (!verifier.callers.includes(sub))
      return c.json({ error: "forbidden", message: `${sub} may not ask for admission` }, 403);
    const a = parseAdmission(await c.req.json().catch(() => null));
    if (!a) return c.json({ error: "invalid", message: "Not an admission request" }, 400);
    const refusal = await admissionGuard(extensions, a);
    if (refusal) return c.json(refusal.body, refusal.status);
    return c.body(null, 204);
  });
}
