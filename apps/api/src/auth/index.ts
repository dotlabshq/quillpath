// Picks the authenticator from the environment. Realm is the default; dev mode (no sign-in,
// owner rights) runs only when AUTH_MODE=dev is set, never with NODE_ENV=production, and only
// listening on loopback (security review L3). `pnpm dev` sets AUTH_MODE=dev for you.

import type { Authenticator } from "../principal.ts";
import { devAuthenticator } from "./dev.ts";
import { realmVerifiersFromEnv, type RealmEnv } from "./realm-env.ts";
import { realmAuthenticator } from "./realm.ts";

export type AuthMode = "dev" | "realm";

export interface AuthEnv extends RealmEnv {
  AUTH_MODE?: string | undefined;
  NODE_ENV?: string | undefined;
  /** The api's listen address; dev mode accepts only loopback. */
  HOST?: string | undefined;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

export function authModeOf(env: AuthEnv): AuthMode {
  const mode = env.AUTH_MODE || "realm";
  if (mode !== "dev" && mode !== "realm")
    throw new Error(`AUTH_MODE must be dev or realm, not ${mode}`);
  if (mode === "dev" && env.NODE_ENV === "production")
    throw new Error("AUTH_MODE=dev is refused when NODE_ENV=production");
  if (mode === "dev" && env.HOST && !LOOPBACK.has(env.HOST))
    throw new Error(`AUTH_MODE=dev listens on loopback only, not HOST=${env.HOST}`);
  return mode;
}

export function authFromEnv(env: AuthEnv): { mode: AuthMode; auth: Authenticator } {
  const mode = authModeOf(env);
  if (mode === "dev") return { mode, auth: devAuthenticator() };
  return { mode, auth: realmAuthenticator(realmVerifiersFromEnv(env)) };
}
