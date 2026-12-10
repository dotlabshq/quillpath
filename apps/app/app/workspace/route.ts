// The workspace switcher, and where org-service's pages return after choosing, creating or
// joining an org: /app/workspace?org=<id or slug> (lib/server/first-run.ts). Not /org: on this
// host /org/* is org-service's pages (decision 69).

import type { NextRequest } from "next/server";
import { serverConfig } from "@/lib/server/config";
import { switchOrg } from "@/lib/server/first-run";
import { SESSION_COOKIE } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  return switchOrg(q.get("org") ?? "", {
    config: serverConfig(),
    sessionCookie: req.cookies.get(SESSION_COOKIE)?.value,
    secure: process.env.NODE_ENV === "production",
  });
}
