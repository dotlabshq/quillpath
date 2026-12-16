// The Hono app: /healthz, then authentication, REST /v1 and MCP /v1/mcp.
// `main.ts` serves it; tests call `app.request` directly.
//
// With `mcpOAuth` (realm mode, MCP_PUBLIC_URL set), /v1/mcp answers OAuth clients through
// @baseworks/mcp (mcp-oauth.ts) and serves its protected resource metadata at the host root;
// keys and a person's realm token keep the key-authenticated MCP (mcp.ts).

import { createServices, type WebhookUrlCheck } from "@quillpath/core";
import { forOrg, type Database } from "@quillpath/db";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Extensions } from "@baseworks/extensions";
import { mountAdmission, type AdmissionVerifier } from "./admission.ts";
import { mountCalendarFeed, mountCalendarSettings } from "./calendar.ts";
import { errorBody, toErrorResponse } from "./errors.ts";
import { forRequest, type ExtensionServices } from "./extensions.ts";
import { LOCAL_ONLY, WHOAMI, mcpHandler } from "./mcp.ts";
import { oauthMcp, wantsOAuth, type OAuthMcpConfig, type ToolRunner } from "./mcp-oauth.ts";
import { OPERATIONS, runOperation, type Operation } from "./operations.ts";
import { authenticate, type AppEnv, type Authenticator, type Principal } from "./principal.ts";
import { sessionOf } from "./session.ts";
import { mountRest } from "./rest.ts";

export interface AppOptions {
  db: Database;
  /** Loaded extensions (extensions.ts); none: every hook is a no-op. */
  extensions?: Extensions<ExtensionServices>;
  auth: Authenticator;
  /** The webhook URL policy (https and SSRF outside dev). */
  webhookUrls?: WebhookUrlCheck;
  now?: () => Date;
  /** MCP sign-in through the realm's OAuth (decision 85). */
  mcpOAuth?: OAuthMcpConfig;
  /** quillpath's public origin (APP_PUBLIC_URL), for addresses the api hands out. */
  publicUrl?: string;
  /** org-service's admission call (admission.ts); none: POST /_/admission answers 404. */
  admission?: AdmissionVerifier | null;
}

export function createApp(options: AppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const onError = (err: Error, c: Context) => {
    const { status, body } = toErrorResponse(err);
    if (status === 500) console.error("api: unhandled error", err);
    return c.json(body, status);
  };
  const withServices: MiddlewareHandler<AppEnv> = async (c, next) => {
    const ext = forRequest(
      options.extensions,
      c.get("principal"),
      c.get("workspaceName"),
      c.get("directory"),
    );
    c.set("ext", ext);
    c.set(
      "services",
      createServices({
        open: (orgId) => forOrg(options.db, orgId),
        onCommit: (events) => ext.emit(events),
        directory: c.get("directory"),
        ...(c.get("contacts") ? { contacts: c.get("contacts")! } : {}),
        ...(options.webhookUrls ? { webhooks: { check: options.webhookUrls } } : {}),
        ...(options.now ? { now: options.now } : {}),
      }),
    );
    await next();
  };

  // JSON is never sniffed as anything else (security review, Info on M6).
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
  });
  app.onError(onError);
  app.notFound((c) => c.json(errorBody("not_found", "No such route"), 404));

  app.get("/healthz", (c) => c.json({ ok: true, service: "quillpath-api" }));
  // org-service's own token, not a person's: outside /v1 and its authentication.
  mountAdmission(app, options.extensions, options.admission);

  if (options.mcpOAuth) {
    const mcp = oauthMcp(options.mcpOAuth, toolRunner(options.auth, withServices, onError));
    app.get(mcp.metadata_path, (c) => mcp.metadata(c));
    app.use("/v1/mcp", async (c, next) =>
      wantsOAuth(c.req.header("Authorization")) ? mcp.handle(c) : next(),
    );
  }

  // The calendar feed answers to its token, not to a sign-in (decision 91).
  const calendar = {
    db: options.db,
    ...(options.publicUrl ? { publicUrl: options.publicUrl } : {}),
    ...(options.now ? { now: options.now } : {}),
  };
  mountCalendarFeed(app, calendar);

  // At most 1 MB of body, refused before anything reads it (security review L6, B4).
  app.use(
    "/v1/*",
    bodyLimit({
      maxSize: 1_000_000,
      onError: (c) => c.json(errorBody("invalid", "The request body is too large"), 413),
    }),
  );
  app.use("/v1/*", authenticate(options.auth));
  app.use("/v1/*", withServices);

  app.all("/v1/mcp", mcpHandler);
  // Extensions' routes and settings, after authentication (GET /v1/x lists what is loaded).
  if (options.extensions)
    app.route(
      "/v1/x",
      options.extensions.routes((c) => (c as Context<AppEnv>).get("ext")?.base),
    );
  mountCalendarSettings(app, calendar);
  mountRest(app);
  return app;
}

/**
 * The OAuth tools' way in: a small app that is never served, with the same authentication and
 * services as /v1, run in process with the realm token @baseworks/mcp exchanged for the agent.
 */
function toolRunner(
  auth: Authenticator,
  withServices: MiddlewareHandler<AppEnv>,
  onError: (err: Error, c: Context) => Response,
): ToolRunner {
  const tools = new Hono<AppEnv>();
  tools.onError(onError);
  tools.use("*", authenticate(auth));
  tools.use("*", withServices);
  tools.post("/:tool", async (c) => {
    const principal: Principal = { ...c.get("principal"), actorType: "mcp" };
    const services = c.get("services");
    const name = c.req.param("tool");
    if (name === WHOAMI.name)
      return c.json(await sessionOf(principal, services, c.get("workspaceName")));
    const op = (OPERATIONS as readonly Operation[]).find((o) => o.name === name);
    if (!op?.mcp || (services.hasContactDirectory && LOCAL_ONLY.has(op.name)))
      return c.json(errorBody("not_found", "No such tool"), 404);
    const { idempotencyKey, ...input } = (await c.req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const writeOptions = typeof idempotencyKey === "string" ? { idempotencyKey } : {};
    return c.json(
      await runOperation(op, services, principal, input, writeOptions, (o, i) =>
        c.get("ext").before(o, i),
      ),
    );
  });
  return (tool, realmToken, orgId, args) =>
    Promise.resolve(
      tools.request(`/${tool}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${realmToken}`,
          "Content-Type": "application/json",
          ...(orgId ? { "X-Org-Id": orgId } : {}),
        },
        body: JSON.stringify(args ?? {}),
      }),
    );
}
