// MCP at /v1/mcp: streamable HTTP, stateless (a new server per request; all
// state is in the database), JSON responses. Same principal as REST, recorded
// with actor type `mcp`. Tools are the operations table: core's zod schemas
// as input, core's functions behind them, nothing else in between.
//
// Invariant 4: no tool sends anything to a client. `raise_suggestion` is how an
// agent proposes; deciding (`act_on_suggestion`) is left to a person.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { idempotencyKeySchema, type Services } from "@quillpath/core";
import type { Context } from "hono";
import { errorBody, toErrorResponse } from "./errors.ts";
import { OPERATIONS, runOperation, type Operation, type OperationGuard } from "./operations.ts";
import type { AppEnv, Principal } from "./principal.ts";
import { sessionOf } from "./session.ts";

export const MCP_SERVER_NAME = "quillpath";
export const MCP_SERVER_VERSION = "0.3.15";

/** Every tool is `quillpath_<operation>`: the realm's `<service>_<verb>` rule (@baseworks/mcp). */
export const toolName = (operation: string) => `quillpath_${operation}`;

export const WHOAMI = {
  name: "whoami",
  title: "Who am I",
  description:
    "The workspace (org) you are in, your role and scopes, and how your writes are recorded. principal.role is your role in the organization (owner, admin, member, viewer); user.role and workspace.role are the quillpath role it gives (admin, member, read_only). principal.scopes is what this connection may do (read, write).",
} as const;

const BASE_INSTRUCTIONS = [
  "quillpath is a CRM for small service businesses that answers one question per deal: whose turn is it?",
  "Each deal has a ball (mine: we act; theirs: the client acts; done) and an owner (the responsible teammate); they are separate.",
  "Start with quillpath_whoami and quillpath_get_desk; quillpath_list_deals and quillpath_search find deals, quillpath_get_deal shows one with its company, contact and timeline.",
  "Change a deal with quillpath_update_deal (its company and contact too), quillpath_move_ball, quillpath_assign_owner, quillpath_add_note, quillpath_log_contact.",
  "Meetings: quillpath_schedule_meeting puts one on a deal (its next step is set and it moves to theirs), quillpath_list_meetings shows a window, quillpath_update_meeting and quillpath_cancel_meeting change one.",
  "Mail: quillpath_ingest_message hands quillpath one message from the organization's shared mailbox; it finds the deal by thread, tag or address and sets whose turn it is.",
  "Poll quillpath_changes_since with the last next value to see what changed.",
  "Fields a person set are locked; your writes are recorded with actor type mcp.",
  "Nothing is ever sent to a client from here. To propose a follow-up, a question or a deal to confirm, use quillpath_raise_suggestion: a person decides in quillpath.",
  "Every write returns a commandId; quillpath_undo takes the latest one back. Pass idempotencyKey to make a retry safe.",
];
const LOCAL_RECORDS =
  "To keep records current from another system, look them up with quillpath_lookup_external and write them with quillpath_upsert_companies, quillpath_upsert_people and quillpath_upsert_deals (up to 100 per call, safe to repeat).";
const DIRECTORY_RECORDS =
  "Companies and people live in the organization's contact directory: create them with quillpath_create_deal (companyName, contactName) or quillpath_update_deal, read them with quillpath_get_company and quillpath_get_person. quillpath_lookup_external finds them by another system's id, and quillpath_upsert_deals keeps deals current from another system, linked to them by id or external id.";

/** Tools that write companies or people one by one in quillpath: not offered with the directory. */
export const LOCAL_ONLY = new Set(["upsert_companies", "upsert_people"]);

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

function toolError(err: unknown) {
  const { status, body } = toErrorResponse(err);
  if (status === 500) console.error("api: mcp tool failed", err);
  return { ...text(body), isError: true };
}

function annotations(op: Operation) {
  return op.write
    ? {
        readOnlyHint: false,
        destructiveHint: op.name === "undo",
        idempotentHint: op.name.startsWith("upsert_"),
        openWorldHint: false,
      }
    : { readOnlyHint: true, openWorldHint: false };
}

/** The server's instructions, the same on the key and the OAuth path. */
export function mcpInstructions(directory: boolean): string {
  return [...BASE_INSTRUCTIONS, directory ? DIRECTORY_RECORDS : LOCAL_RECORDS].join(" ");
}

export function buildMcpServer(
  services: Services,
  principal: Principal,
  workspaceName: string | undefined,
  guard: OperationGuard,
): McpServer {
  const directory = services.hasContactDirectory;
  const instructions = mcpInstructions(directory);
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { instructions },
  );

  server.registerTool(
    toolName(WHOAMI.name),
    {
      title: WHOAMI.title,
      description: WHOAMI.description,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return text(await sessionOf(principal, services, workspaceName));
      } catch (err) {
        return toolError(err);
      }
    },
  );

  for (const op of OPERATIONS as readonly Operation[]) {
    if (!op.mcp) continue;
    if (directory && LOCAL_ONLY.has(op.name)) continue;
    const inputSchema = op.input
      ? op.write
        ? op.input.extend({
            idempotencyKey: idempotencyKeySchema
              .optional()
              .describe(
                "Any unique string; a retry with the same key and input returns the first result.",
              ),
          })
        : op.input
      : undefined;
    const call = async (args: Record<string, unknown> | undefined) => {
      try {
        const { idempotencyKey, ...input } = args ?? {};
        const options = typeof idempotencyKey === "string" ? { idempotencyKey } : {};
        return text(await runOperation(op, services, principal, input, options, guard));
      } catch (err) {
        return toolError(err);
      }
    };
    const config = {
      title: op.title,
      description: op.description,
      annotations: annotations(op),
    };
    if (inputSchema)
      server.registerTool(toolName(op.name), { ...config, inputSchema }, (args) => call(args));
    else server.registerTool(toolName(op.name), config, () => call(undefined));
  }
  return server;
}

export async function mcpHandler(c: Context<AppEnv>): Promise<Response> {
  if (c.req.method !== "POST")
    // No server-to-client stream and no sessions: GET and DELETE are not offered.
    return c.json(errorBody("method_not_allowed", "Use POST for MCP requests"), 405, {
      Allow: "POST",
    });
  const principal: Principal = { ...c.get("principal"), actorType: "mcp" };
  const server = buildMcpServer(c.get("services"), principal, c.get("workspaceName"), (o, i) =>
    c.get("ext").before(o, i),
  );
  // No sessionIdGenerator: stateless mode.
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
}
