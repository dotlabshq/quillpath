// Test helpers: the app over a migrated temporary database, and a request
// function that speaks JSON with dev-mode identity headers.

import type { AdmissionVerifier } from "./admission.ts";
import type { Extension } from "@baseworks/extensions";
import { extensionsFromEnv, type ExtensionServices } from "./extensions.ts";
import { openTempDatabase, type TempDatabase } from "@quillpath/db/testing";
import { type WebhookUrlCheck } from "@quillpath/core";
import type { Hono } from "hono";
import type { OAuthMcpConfig } from "./mcp-oauth.ts";
import { createApp } from "./app.ts";
import { DEV_ORG, devAuthenticator } from "./auth/dev.ts";
import type { AppEnv, Authenticator } from "./principal.ts";

export interface Caller {
  user?: string;
  org?: string;
  scopes?: string;
  idempotencyKey?: string;
  headers?: Record<string, string>;
}

export interface JsonResponse<T = Record<string, unknown>> {
  status: number;
  body: T;
}

export interface TestApi {
  app: Hono<AppEnv>;
  db: TempDatabase;
  call<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    caller?: Caller,
  ): Promise<JsonResponse<T>>;
  cleanup(): void;
}

export async function testApi(
  options: {
    auth?: Authenticator;
    webhookUrls?: WebhookUrlCheck;
    mcpOAuth?: OAuthMcpConfig;
    /** Extension objects to load, as APP_EXTENSIONS would. */
    extensions?: Extension<ExtensionServices>[];
    /** org-service's admission verifier (admission.ts). */
    admission?: AdmissionVerifier;
  } = {},
): Promise<TestApi> {
  const db = await openTempDatabase();
  const extensions = options.extensions
    ? await extensionsFromEnv({}, db.db, options.extensions)
    : undefined;
  const app = createApp({
    db: db.db,
    ...(extensions ? { extensions } : {}),
    auth: options.auth ?? devAuthenticator(),
    ...(options.webhookUrls ? { webhookUrls: options.webhookUrls } : {}),
    ...(options.mcpOAuth ? { mcpOAuth: options.mcpOAuth } : {}),
    ...(options.admission ? { admission: options.admission } : {}),
  });
  return {
    app,
    db,
    async call<T>(method: string, path: string, body?: unknown, caller: Caller = {}) {
      const headers: Record<string, string> = {
        "X-Org-Id": caller.org ?? DEV_ORG,
        ...(caller.user ? { "X-Dev-User": caller.user } : {}),
        ...(caller.scopes ? { "X-Dev-Scopes": caller.scopes } : {}),
        ...(caller.idempotencyKey ? { "Idempotency-Key": caller.idempotencyKey } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...caller.headers,
      };
      const res = await app.request(path, {
        method,
        headers,
        ...(body !== undefined
          ? { body: typeof body === "string" ? body : JSON.stringify(body) }
          : {}),
      });
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : {}) as T };
    },
    cleanup: () => db.cleanup(),
  };
}
