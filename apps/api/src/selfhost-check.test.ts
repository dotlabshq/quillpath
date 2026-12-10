import { describe, expect, it } from "vitest";
import { selfHostWarnings } from "./selfhost-check.ts";

describe("self-host warnings (L8)", () => {
  const dev = { SELFHOST_REALM_NODE_ENV: "development", SELFHOST_AUTH_DEV_MODE: "1" };

  it("say nothing on localhost or outside the self-host compose", () => {
    expect(selfHostWarnings({ ...dev, APP_PUBLIC_URL: "http://localhost:8080" })).toEqual([]);
    expect(selfHostWarnings({ APP_PUBLIC_URL: "http://crm.example.com" })).toEqual([]);
  });

  it("name each development setting left on a public address", () => {
    const w = selfHostWarnings({ ...dev, APP_PUBLIC_URL: "http://crm.example.com" });
    expect(w).toHaveLength(3);
    expect(w.join("\n")).toMatch(/plain http/);
    expect(w.join("\n")).toMatch(/REALM_NODE_ENV/);
    expect(w.join("\n")).toMatch(/AUTH_DEV_MODE=1/);
  });

  it("are quiet once the site is set up for production", () => {
    expect(
      selfHostWarnings({
        APP_PUBLIC_URL: "https://crm.example.com",
        SELFHOST_REALM_NODE_ENV: "production",
        SELFHOST_AUTH_DEV_MODE: "0",
      }),
    ).toEqual([]);
  });
});
