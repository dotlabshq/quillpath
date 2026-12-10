// The browser's same-origin door to the api (lib/server/proxy.ts):
// /api/v1/<path> on the web's origin → API_URL/v1/<path>.

import type { NextRequest } from "next/server";
import { serverConfig } from "@/lib/server/config";
import { proxy } from "@/lib/server/proxy";
import { SESSION_COOKIE } from "@/lib/server/session";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  return proxy(req, path, {
    config: serverConfig(),
    sessionCookie: req.cookies.get(SESSION_COOKIE)?.value,
  });
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
