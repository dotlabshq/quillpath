// MCP for clients that sign in with OAuth (Claude Code, Claude Desktop): decision 85.
//
// Everything OAuth is the realm's @baseworks/mcp:
// - the 401 challenge and the protected resource metadata;
// - the audience check (the token is for MCP_PUBLIC_URL, exactly);
// - the exchange at auth-service for a short realm token.
// quillpath only says which tools there are. Each tool runs the same operation as REST and the
// key-authenticated MCP, through the api's own authentication with that realm token, so the
// permissions are org's and the actor is the person's agent (`agent:<client>@<handle>`).
//
// Keys (`bwt_…`) and a person's own realm token keep using mcp.ts on the same endpoint:
// `wantsOAuth` decides per request.

import { composeTools, defineTool, mcpServer, type McpMount, type McpTool } from "@baseworks/mcp";
import { idempotencyKeySchema } from "@quillpath/core";
import { z } from "zod";
import {
  LOCAL_ONLY,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  WHOAMI,
  mcpInstructions,
  toolName,
} from "./mcp.ts";
import { OPERATIONS, type Operation } from "./operations.ts";

export interface OAuthMcpConfig {
  /** MCP_PUBLIC_URL: this endpoint's public URL, the audience of its tokens. */
  resource: string;
  /** AUTH_ISSUER: the realm's issuer, named as the authorization server. */
  issuer: string;
  /** AUTH_URL: auth-service's API (the exchange, the keys). */
  authUrl: string;
  /** The api's own service token (`quillpath-api`), which auth lets exchange (AUTH_OAUTH_EXCHANGERS). */
  serviceToken: () => Promise<string>;
  /** Companies and people are in the contact directory: the local-only tools are not offered. */
  directory: boolean;
  /** Tests: the realm's keys instead of fetching them, and the fetch for the exchange. */
  jwks?: { keys: Array<Record<string, unknown>> };
  fetch?: typeof fetch;
}

/**
 * Runs one tool as the realm token's principal and answers the api's usual JSON: the result, or
 * `{ error: { code, message } }` with its status. app.ts gives it an in-process app, so nothing
 * leaves the process.
 */
export type ToolRunner = (
  tool: string,
  realmToken: string,
  orgId: string | undefined,
  args: unknown,
) => Promise<Response>;

/** A bearer that @baseworks/mcp should take: none at all (it answers the challenge), or an OAuth token. */
export function wantsOAuth(authorization: string | undefined): boolean {
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization?.trim() ?? "")?.[1]?.trim();
  if (!bearer) return true;
  const parts = bearer.split(".");
  if (parts.length !== 3) return false; // bwt_ keys and anything that is not a JWT
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as {
      via?: unknown;
    };
    return claims.via === "oauth";
  } catch {
    return false;
  }
}

/** Thrown for an error answer, in the shape @baseworks/mcp turns into a tool error. */
class ToolFailure extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function inputOf(op: Operation) {
  if (!op.input) return z.object({});
  if (!op.write) return op.input;
  return op.input.extend({
    idempotencyKey: idempotencyKeySchema
      .optional()
      .describe("Any unique string; a retry with the same key and input returns the first result."),
  });
}

export function oauthTools(run: ToolRunner, directory: boolean): McpTool[] {
  const call = async (
    name: string,
    ctx: { realm_token: string; org_id?: string | undefined },
    args: unknown,
  ) => {
    const res = await run(name, ctx.realm_token, ctx.org_id, args ?? {});
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    if (!res.ok)
      throw new ToolFailure(
        body?.error?.code ?? "internal",
        res.status,
        body?.error?.message ?? "The tool failed",
      );
    return body;
  };

  const tools: McpTool[] = [
    defineTool({
      name: toolName(WHOAMI.name),
      title: WHOAMI.title,
      description: WHOAMI.description,
      input: z.object({}),
      access: "read",
      run: (ctx) => call(WHOAMI.name, ctx, {}),
    }),
  ];
  for (const op of OPERATIONS as readonly Operation[]) {
    if (!op.mcp) continue;
    if (directory && LOCAL_ONLY.has(op.name)) continue;
    tools.push(
      defineTool({
        name: toolName(op.name),
        title: op.title,
        description: op.description,
        input: inputOf(op),
        access: op.write ? "write" : "read",
        run: (ctx, args) => call(op.name, ctx, args),
      }),
    );
  }
  return composeTools(tools);
}

export function oauthMcp(cfg: OAuthMcpConfig, run: ToolRunner): McpMount {
  return mcpServer({
    resource: cfg.resource,
    issuer: cfg.issuer,
    auth_url: cfg.authUrl,
    service_token: cfg.serviceToken,
    tools: oauthTools(run, cfg.directory),
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
    resource_name: "quillpath",
    instructions: mcpInstructions(cfg.directory),
    ...(cfg.jwks ? { jwks: cfg.jwks as never } : {}),
    ...(cfg.fetch ? { fetch: cfg.fetch } : {}),
  });
}
