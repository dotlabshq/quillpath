// REST v1. Each route maps the request (path, query, body, Idempotency-Key)
// onto an operation's input and returns what core returns. Shapes are core's
// zod schemas and views; the routes match apps/app/lib/data/adapter.ts.

import type { Context, Hono } from "hono";
import { HttpError } from "./errors.ts";
import { operation, runOperation, type OperationName } from "./operations.ts";
import { authorize, type AppEnv } from "./principal.ts";
import { sessionOf } from "./session.ts";

type Ctx = Context<AppEnv>;
type Method = "get" | "post" | "patch" | "delete";

/** Query parameters that are numbers in core's schemas; parsed here so zod sees a number. */
const NUMERIC_QUERY = new Set(["limit", "since"]);

function queryInput(c: Ctx): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c.req.query())) {
    out[k] = NUMERIC_QUERY.has(k) && /^\d{1,15}$/.test(v) ? Number(v) : v;
  }
  return out;
}

async function bodyInput(c: Ctx): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError("invalid", "The body is not valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError("invalid", "The body must be a JSON object");
  return value as Record<string, unknown>;
}

export function mountRest(app: Hono<AppEnv>): void {
  const route = (
    method: Method,
    path: string,
    name: OperationName,
    toInput: (c: Ctx) => unknown | Promise<unknown>,
    status: 200 | 201 | 202 = 200,
  ) => {
    const op = operation(name);
    app[method](path, async (c) => {
      const input = await toInput(c);
      const key = c.req.header("Idempotency-Key");
      const result = await runOperation(
        op,
        c.get("services"),
        c.get("principal"),
        input,
        key !== undefined ? { idempotencyKey: key } : {},
        (o, i) => c.get("ext").before(o, i),
      );
      return c.json(result as object, status);
    });
  };
  const id = (c: Ctx) => c.req.param("id");
  const query = queryInput;
  const body = bodyInput;

  app.get("/v1/session", async (c) => {
    const p = c.get("principal");
    const decision = authorize(p, "records.read");
    if (!decision.ok) throw new HttpError("forbidden", decision.message);
    const session = await sessionOf(p, c.get("services"), c.get("workspaceName"));
    // Links extensions add (none in quillpath itself).
    return c.json({ ...session, extensions: await c.get("ext").menu() });
  });
  route("get", "/v1/teammates", "list_teammates", () => ({}));
  route("get", "/v1/desk", "get_desk", query);
  route("get", "/v1/search", "search", query);
  route("get", "/v1/events", "changes_since", query);
  route("get", "/v1/lookup", "lookup_external", query);

  // Batch upserts by external id. Registered before /:id so "upsert" is not an id.
  route("post", "/v1/companies/upsert", "upsert_companies", body);
  route("post", "/v1/people/upsert", "upsert_people", body);
  route("post", "/v1/deals/upsert", "upsert_deals", body);

  route("get", "/v1/deals", "list_deals", query);
  route("post", "/v1/deals", "create_deal", body, 201);
  route("get", "/v1/deals/:id", "get_deal", (c) => ({ id: id(c) }));
  route("patch", "/v1/deals/:id", "update_deal", async (c) => ({ ...(await body(c)), id: id(c) }));
  route("post", "/v1/deals/:id/ball", "move_ball", async (c) => ({
    ...(await body(c)),
    id: id(c),
  }));
  route("post", "/v1/deals/:id/owner", "assign_owner", async (c) => ({
    ...(await body(c)),
    id: id(c),
  }));
  route("post", "/v1/deals/:id/notes", "add_note", async (c) => ({
    ...(await body(c)),
    id: id(c),
  }));
  route("post", "/v1/deals/:id/contacts", "log_contact", (c) => ({ id: id(c) }));
  route("get", "/v1/deals/:id/interactions", "list_interactions", (c) => ({ id: id(c) }));
  route(
    "post",
    "/v1/deals/:id/meetings",
    "schedule_meeting",
    async (c) => ({ ...(await body(c)), id: id(c) }),
    201,
  );
  route("get", "/v1/meetings", "list_meetings", query);
  route("post", "/v1/mail/messages", "ingest_message", body, 201);
  route("patch", "/v1/meetings/:id", "update_meeting", async (c) => ({
    ...(await body(c)),
    id: id(c),
  }));
  route("delete", "/v1/meetings/:id", "cancel_meeting", (c) => ({ id: id(c) }));

  route("get", "/v1/companies/:id", "get_company", (c) => ({ id: id(c) }));
  route("get", "/v1/people/:id", "get_person", (c) => ({ id: id(c) }));

  route("get", "/v1/suggestions", "list_suggestions", (c) => {
    const status = c.req.query("status");
    if (status !== undefined && status !== "open")
      throw new HttpError("invalid", "Only status=open is supported", [
        { path: "status", message: "Expected open" },
      ]);
    return {};
  });
  route("post", "/v1/suggestions", "raise_suggestion", body, 201);
  route("post", "/v1/suggestions/:id/:verb", "act_on_suggestion", async (c) => ({
    ...(await body(c)),
    id: id(c),
    verb: c.req.param("verb"),
  }));

  route("post", "/v1/commands/:id/undo", "undo", (c) => ({ commandId: id(c) }));

  // Administration (an admin signed in; not MCP tools).
  route("get", "/v1/webhooks", "list_webhooks", () => ({}));
  route("post", "/v1/webhooks", "create_webhook", body, 201);
  route("patch", "/v1/webhooks/:id", "update_webhook", async (c) => ({
    ...(await body(c)),
    id: id(c),
  }));
  route("delete", "/v1/webhooks/:id", "delete_webhook", (c) => ({ id: id(c) }));
  route("get", "/v1/webhooks/:id/deliveries", "list_webhook_deliveries", (c) => ({
    ...query(c),
    id: id(c),
  }));
  route("post", "/v1/webhooks/:id/ping", "ping_webhook", (c) => ({ id: id(c) }), 202);
}
