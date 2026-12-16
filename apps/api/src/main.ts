// Starts the api. `pnpm --filter @quillpath/api dev` runs this with tsx.
//
//   PORT           default 4872
//   AUTH_MODE      realm (default) or dev (`pnpm dev`; loopback only, never in production)
//   DATABASE_URL   default file:<repo>/.data/quillpath.db, or the Flect binding
//                  when FLECT_BROKER_URL is set (packages/db connect())
//   MIGRATE_ON_START  default on outside production
//   WEBHOOKS_DELIVER  1 runs webhook delivery in this process (default on outside production;
//                     moves to the worker in B8)
//   WEBHOOKS_ALLOW_LOCAL  1 lets webhooks use http and private addresses in realm mode (a
//                     local receiver); always on in dev mode, refused in production
//   HOST           default 127.0.0.1; the image sets 0.0.0.0
//   EXPOSED_AT     /v1 on Flect, where the public route strips that prefix (src/exposed.ts)
//   APP_PUBLIC_URL realm: quillpath's public origin, sent with the manifest to org-service
//   MCP_PUBLIC_URL realm: https://<host>/v1/mcp turns on MCP sign-in through OAuth (decision 85)
//   APP_EXTENSIONS, APP_EXTENSIONS_REQUIRED  extensions to load (src/extensions.ts); empty: none
//   ADMISSION_AUDIENCE, ADMISSION_CALLERS   org-service's admission call (src/admission.ts), realm only

import { lookup } from "node:dns/promises";
import { serve } from "@hono/node-server";
import { close, connect, migrate } from "@quillpath/db";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { admissionVerifierFromEnv } from "./admission.ts";
import { createApp } from "./app.ts";
import { maskCalendarPath } from "./calendar.ts";
import { authFromEnv } from "./auth/index.ts";
import { selfHostWarnings } from "./selfhost-check.ts";
import { manifestRegistrar, mcpOAuthFromEnv } from "./auth/realm-env.ts";
import { exposedPrefix, withExposedPrefix } from "./exposed.ts";
import { extensionsFromEnv } from "./extensions.ts";
import { webhookUrlCheck } from "./webhooks/address.ts";
import { startWebhookDelivery } from "./webhooks/runner.ts";
import { httpSender } from "./webhooks/sender.ts";

const env = process.env;
const port = Number(env["PORT"] ?? 4872);
const production = env["NODE_ENV"] === "production";
const { mode, auth } = authFromEnv(env);
for (const w of selfHostWarnings(env)) console.warn(`api: WARNING: ${w}`);

const repoDb = `file:${fileURLToPath(new URL("../../../.data/quillpath.db", import.meta.url))}`;
const db = await connect(env["DATABASE_URL"] || env["FLECT_BROKER_URL"] ? {} : { url: repoDb });
if ((env["MIGRATE_ON_START"] ?? (production ? "0" : "1")) === "1") {
  const result = await migrate(db);
  console.log(`api: migrations applied; search: ${result.search}`);
}

if (production && env["WEBHOOKS_ALLOW_LOCAL"] === "1")
  throw new Error("WEBHOOKS_ALLOW_LOCAL is refused when NODE_ENV=production");
const allowLocal = mode === "dev" || env["WEBHOOKS_ALLOW_LOCAL"] === "1";
const webhookUrls = webhookUrlCheck({
  allowLocal,
  resolve: (host) => lookup(host, { all: true }),
});
const stopDelivery =
  (env["WEBHOOKS_DELIVER"] ?? (production ? "0" : "1")) === "1"
    ? startWebhookDelivery({ db, send: httpSender({ allowLocal }) })
    : undefined;
console.log(
  `api: webhook delivery ${stopDelivery ? "on" : "off"}${allowLocal ? " (local addresses allowed)" : ""}`,
);

// Realm mode: quillpath's manifest goes to org-service at boot, and again until it is
// accepted. Not tied to health: while org cannot answer, requests are refused anyway (no
// permission set), and a health check failing on it would restart the api in a loop.
const register = mode === "realm" ? manifestRegistrar(env, env["APP_PUBLIC_URL"] ?? "") : undefined;
if (mode === "realm" && !register)
  console.warn("api: no service identity; the manifest is not registered");
let registerTimer: ReturnType<typeof setTimeout> | undefined;
const registerUntilAccepted = async (attempt = 1): Promise<void> => {
  if (!register) return;
  try {
    await register();
    console.log("api: manifest registered with org-service");
  } catch (e) {
    const wait = Math.min(60_000, 2_000 * attempt);
    console.warn(
      `api: manifest registration failed (${(e as Error).name}); retrying in ${wait / 1000}s`,
    );
    registerTimer = setTimeout(() => void registerUntilAccepted(attempt + 1), wait);
  }
};
void registerUntilAccepted();

const root = new Hono();
// Method, path, status and time only: query strings (search terms) and bodies are never logged.
root.use("*", async (c, next) => {
  const started = performance.now();
  await next();
  const ms = Math.round(performance.now() - started);
  // A calendar feed's token is its key: masked (decision 91).
  console.log(`${c.req.method} ${maskCalendarPath(c.req.path)} ${c.res.status} ${ms}ms`);
});
const mcpOAuth = mode === "realm" ? mcpOAuthFromEnv(env) : undefined;
console.log(
  `api: MCP sign-in ${mcpOAuth ? `through OAuth for ${mcpOAuth.resource}` : "with keys only"}`,
);
const extensions = await extensionsFromEnv(env, db);
const loaded = extensions.list().map((e) => `${e.name} ${e.version}`);
console.log(`api: extensions ${loaded.length ? loaded.join(", ") : "none"}`);
root.route(
  "/",
  createApp({
    db,
    auth,
    webhookUrls,
    extensions,
    admission: mode === "realm" ? admissionVerifierFromEnv(env) : null,
    ...(mcpOAuth ? { mcpOAuth } : {}),
    ...(env["APP_PUBLIC_URL"] ? { publicUrl: env["APP_PUBLIC_URL"] } : {}),
  }),
);

const exposedAt = exposedPrefix(env["EXPOSED_AT"]);
const server = serve(
  {
    fetch: withExposedPrefix((req: Request) => root.fetch(req), exposedAt),
    port,
    hostname: env["HOST"] ?? "127.0.0.1",
  },
  () =>
    console.log(
      `api: listening on :${port}, AUTH_MODE=${mode}${exposedAt ? `, exposed at ${exposedAt}` : ""}`,
    ),
);

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stopDelivery?.();
    clearTimeout(registerTimer);
    server.close();
    close(db);
    process.exit(0);
  });
