// The Customers screen's same-origin door to customers-service (lib/server/proxy.ts):
// /api/customers/<path> on the web's origin → CUSTOMERS_SERVICE_URL/api/<path>.

import type { NextRequest } from "next/server";
import { serverConfig } from "@/lib/server/config";
import { customersProxy } from "@/lib/server/proxy";
import { SESSION_COOKIE } from "@/lib/server/session";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  return customersProxy(req, path, {
    config: serverConfig(),
    sessionCookie: req.cookies.get(SESSION_COOKIE)?.value,
  });
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
