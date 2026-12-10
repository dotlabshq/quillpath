// The same-origin door to the api: the browser calls /api/v1/... on the web's
// own origin, and app/api/v1/[...path]/route.ts hands the request here. It
// forwards to API_URL/v1/... with the credentials added server side:
//
//   dev mode     X-Dev-User and X-Org-Id from the server's environment
//   realm mode   Authorization: Bearer <auth /token from the session cookie>,
//                and the browser's X-Org-Id (a preference; the api checks it)
//
// Nothing else crosses: no cookies, no client Authorization or X-Dev-*
// headers, no Set-Cookie back. The prefix is /api/v1, not /v1, because on the
// public host /v1/* is the api itself (REST, MCP, API keys) and /v1/auth/* is
// auth-service; the ingress sends those past the web (decision 50). auth is
// refused here too.

import type { ServerConfig } from "./config";
import { fetchAccessToken, type Fetch } from "./session";

const FORWARDED_REQUEST = ["accept", "content-type", "idempotency-key"];
const FORWARDED_RESPONSE = ["content-type", "cache-control"];
const SEGMENT = /^[A-Za-z0-9._~:@!$&'()*+,;=-]+$/;

export interface ProxyDeps {
  config: ServerConfig;
  /** The auth-service session cookie (realm mode). */
  sessionCookie: string | undefined;
  fetch?: Fetch;
}

function envelope(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export async function proxy(req: Request, path: string[], deps: ProxyDeps): Promise<Response> {
  if (path[0] === "auth") return envelope(404, "not_found", "No such route");
  return forward(req, path, deps, `${deps.config.apiUrl}/v1`, "The quillpath api");
}

/**
 * The Customers screen's door to customers-service (decision 74): /api/customers/<path> →
 * <CUSTOMERS_SERVICE_URL>/api/<path>, realm mode only, with the person's token and the
 * browser's X-Org-Id, exactly as the api door. Companies and people are customers-service's
 * records; quillpath adds no route of its own for them.
 */
export async function customersProxy(
  req: Request,
  path: string[],
  deps: ProxyDeps,
): Promise<Response> {
  const base = deps.config.customersServiceUrl;
  if (deps.config.mode !== "realm" || !base)
    return envelope(404, "not_configured", "The contact directory is not configured here");
  return forward(req, path, deps, `${base}/api`, "The contact directory");
}

async function forward(
  req: Request,
  path: string[],
  deps: ProxyDeps,
  base: string,
  upstreamName: string,
): Promise<Response> {
  const { config } = deps;
  const f = deps.fetch ?? fetch;
  if (path.length === 0 || path.some((s) => s === "." || s === ".." || !SEGMENT.test(s)))
    return envelope(404, "not_found", "No such route");

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST) {
    const v = req.headers.get(name);
    if (v !== null) headers.set(name, v);
  }

  if (config.mode === "dev") {
    headers.set("X-Dev-User", config.devUser);
    headers.set("X-Org-Id", config.devOrg);
  } else {
    let token: string | null;
    try {
      token = await fetchAccessToken(config.authServiceUrl, deps.sessionCookie, f);
    } catch {
      return envelope(502, "upstream", "The sign-in service is unavailable");
    }
    if (!token) return envelope(401, "unauthenticated", "Sign in again");
    headers.set("Authorization", `Bearer ${token}`);
    const org = req.headers.get("x-org-id");
    if (org) headers.set("X-Org-Id", org);
  }

  const url = new URL(req.url);
  const target = `${base}/${path.map(encodeURIComponent).join("/")}${url.search}`;
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let res: Response;
  try {
    res = await f(target, {
      method: req.method,
      headers,
      redirect: "manual",
      cache: "no-store",
      ...(hasBody ? { body: await req.arrayBuffer() } : {}),
    });
  } catch {
    return envelope(502, "upstream", `${upstreamName} is unavailable`);
  }
  const out = new Headers();
  for (const name of FORWARDED_RESPONSE) {
    const v = res.headers.get(name);
    if (v !== null) out.set(name, v);
  }
  if (!out.has("cache-control")) out.set("cache-control", "no-store");
  return new Response(res.status === 204 ? null : await res.arrayBuffer(), {
    status: res.status,
    headers: out,
  });
}
