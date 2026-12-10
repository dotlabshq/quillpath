// A server redirect to a page outside the app (the realm's /auth, /org). Next's redirect()
// prefixes a path with the basePath (/app), so the target is made absolute from the request's
// own origin, as the gateway forwarded it.

import { headers } from "next/headers";

export async function outside(path: string): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? "http";
  return new URL(path, `${proto}://${host}`).toString();
}
