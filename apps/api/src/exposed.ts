// Flect serves the api under the public host at `expose = "/v1"` and strips that
// prefix before the request reaches the container: GET https://host/v1/deals
// arrives as GET /deals. Services of the same app (the web's proxy) call the api
// directly and keep the prefix. So with EXPOSED_AT=/v1 a path that does not start
// with the prefix gets it back; /healthz, which the platform probes directly, is
// left alone, and so is /.well-known/ (the MCP sign-in metadata, at the host root).

export function exposedPrefix(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const prefix = value.replace(/\/+$/, "");
  if (!/^(\/[A-Za-z0-9._-]+)+$/.test(prefix))
    throw new Error(`EXPOSED_AT must be a path such as /v1, not ${value}`);
  return prefix;
}

/** The path the app should route: `path` itself, or `path` with the stripped prefix restored. */
export function restorePath(path: string, prefix: string | undefined): string {
  // /healthz is probed directly; /.well-known/* is published at the host root (RFC 9728);
  // /_/* is for services inside the realm (org-service's admission call), called by name.
  if (!prefix || path === "/healthz" || path.startsWith("/.well-known/") || path.startsWith("/_/"))
    return path;
  if (path === prefix || path.startsWith(`${prefix}/`)) return path;
  return path === "/" ? prefix : `${prefix}${path}`;
}

/** Wraps a fetch handler so it sees the restored path. */
export function withExposedPrefix<A extends unknown[]>(
  handler: (req: Request, ...rest: A) => Response | Promise<Response>,
  prefix: string | undefined,
): (req: Request, ...rest: A) => Response | Promise<Response> {
  if (!prefix) return handler;
  return (req, ...rest) => {
    const url = new URL(req.url);
    const path = restorePath(url.pathname, prefix);
    if (path === url.pathname) return handler(req, ...rest);
    url.pathname = path;
    return handler(new Request(url, req), ...rest);
  };
}
