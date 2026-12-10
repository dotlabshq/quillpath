import { OrgError } from "@baseworks/org";
import { describe, expect, it } from "vitest";
import { iamBases, orgApiBase, upstreamSummary } from "./realm-env.ts";

describe("upstreamSummary", () => {
  it("names the upstream status, so a refused member list reads as OrgError 403", () => {
    expect(upstreamSummary(new OrgError(403, "forbidden", "forbidden"))).toBe("OrgError 403");
  });

  it("never includes the message (it can carry upstream text)", () => {
    expect(upstreamSummary(new TypeError("fetch failed: secret-ish detail"))).toBe("TypeError");
    expect(upstreamSummary("plain")).toBe("Error");
  });
});

describe("service mounts", () => {
  it("names org's API and iam's API and internal mounts (baseworks ADR 0003)", () => {
    expect(orgApiBase("http://org:3000/")).toBe("http://org:3000/api");
    expect(iamBases("http://iam:3000")).toEqual({
      api: "http://iam:3000/api",
      internal: "http://iam:3000/_",
    });
  });
});
