import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { exposedPrefix, restorePath, withExposedPrefix } from "./exposed.ts";

describe("exposed prefix", () => {
  it("reads EXPOSED_AT", () => {
    expect(exposedPrefix(undefined)).toBeUndefined();
    expect(exposedPrefix("")).toBeUndefined();
    expect(exposedPrefix("/v1")).toBe("/v1");
    expect(exposedPrefix("/v1/")).toBe("/v1");
    expect(() => exposedPrefix("v1")).toThrow();
    expect(() => exposedPrefix("/v1/../x")).not.toThrow(); // dots are plain characters here
    expect(() => exposedPrefix("/v 1")).toThrow();
  });

  it("restores a stripped prefix and leaves the rest", () => {
    expect(restorePath("/deals", "/v1")).toBe("/v1/deals");
    expect(restorePath("/mcp", "/v1")).toBe("/v1/mcp");
    expect(restorePath("/", "/v1")).toBe("/v1");
    expect(restorePath("/v1/deals", "/v1")).toBe("/v1/deals");
    expect(restorePath("/v1", "/v1")).toBe("/v1");
    expect(restorePath("/v10/deals", "/v1")).toBe("/v1/v10/deals");
    expect(restorePath("/healthz", "/v1")).toBe("/healthz");
    expect(restorePath("/_/admission", "/v1")).toBe("/_/admission");
    expect(restorePath("/deals", undefined)).toBe("/deals");
  });

  it("routes both forms to the same handler, with method, query and body kept", async () => {
    const app = new Hono();
    app.get("/healthz", (c) => c.text("ok"));
    app.post("/v1/echo", async (c) => c.json({ q: c.req.query("q"), body: await c.req.json() }));
    const handler = withExposedPrefix((req: Request) => app.fetch(req), "/v1");
    const send = (path: string) =>
      handler(
        new Request(`http://api.test${path}?q=1`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ a: 1 }),
        }),
      );
    for (const path of ["/echo", "/v1/echo"]) {
      const res = await send(path);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ q: "1", body: { a: 1 } });
    }
    expect((await handler(new Request("http://api.test/healthz"))).status).toBe(200);
    expect((await handler(new Request("http://api.test/nothing"))).status).toBe(404);
  });
});
