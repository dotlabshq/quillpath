// The private calendar feed: only the owner's meetings, the token as the only key, rotate and
// turn off, the person's own (no keys or other orgs), and no token in the access log.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { icsOf, maskCalendarPath, ownFeedOnly } from "./calendar.ts";
import { testApi, type TestApi } from "./testing.ts";

let api: TestApi;
beforeEach(async () => {
  api = await testApi();
});
afterEach(() => api.cleanup());

const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

async function meeting(title: string, owner = "usr_dev") {
  const d = await api.call<{ dealId: string }>("POST", "/v1/deals", { title: `Deal ${title}` });
  if (owner !== "usr_dev")
    await api.call("POST", `/v1/deals/${d.body.dealId}/owner`, { ownerId: owner });
  await api.call("POST", `/v1/deals/${d.body.dealId}/meetings`, { at: later(2), title });
  return d.body.dealId;
}

const fetchFeed = async (url: string) => {
  const res = await api.app.request(new URL(url).pathname);
  return { status: res.status, type: res.headers.get("content-type"), body: await res.text() };
};

describe("calendar feed", () => {
  it("a person's feed lists the meetings on their deals, and the token is its only key", async () => {
    await meeting("Kickoff, with Ada; budget");
    await meeting("Someone else's", "usr_dev_member");
    expect((await api.call("GET", "/v1/calendar/feed")).body).toEqual({ active: false });
    const made = await api.call<{ url: string }>("POST", "/v1/calendar/feed");
    expect(made.status).toBe(201);
    expect(made.body.url).toMatch(/\/v1\/calendar\/org_dev\/[A-Za-z0-9_-]{43}\.ics$/);
    expect((await api.call("GET", "/v1/calendar/feed")).body).toMatchObject({ active: true });

    const feed = await fetchFeed(made.body.url);
    expect(feed.status).toBe(200);
    expect(feed.type).toContain("text/calendar");
    expect(feed.body).toContain("BEGIN:VCALENDAR");
    expect(feed.body).toContain("SUMMARY:Kickoff\\, with Ada\\; budget");
    expect(feed.body).not.toContain("Someone else");
    expect(feed.body.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);

    // A wrong token, another org with the same token, or a malformed one: 404 alike.
    const path = new URL(made.body.url).pathname;
    const wrong = path.replace(/[A-Za-z0-9_-]{43}\.ics$/, `${"A".repeat(43)}.ics`);
    expect((await api.app.request(wrong)).status).toBe(404);
    expect((await api.app.request(path.replace("/org_dev/", "/org_other/"))).status).toBe(404);
    expect((await api.app.request("/v1/calendar/org_dev/short.ics")).status).toBe(404);
  });

  it("a new address retires the old one; turning it off retires it too", async () => {
    await meeting("Review");
    const first = await api.call<{ url: string }>("POST", "/v1/calendar/feed");
    const second = await api.call<{ url: string }>("POST", "/v1/calendar/feed");
    expect((await fetchFeed(first.body.url)).status).toBe(404);
    expect((await fetchFeed(second.body.url)).status).toBe(200);
    await api.call("DELETE", "/v1/calendar/feed");
    expect((await fetchFeed(second.body.url)).status).toBe(404);
    expect((await api.call("GET", "/v1/calendar/feed")).body).toEqual({ active: false });
  });

  it("each person has their own; a member's feed shows only their deals", async () => {
    await meeting("Owner's");
    await meeting("Member's", "usr_dev_member");
    const mine = await api.call<{ url: string }>("POST", "/v1/calendar/feed", undefined, {
      user: "usr_dev_member",
    });
    const body = (await fetchFeed(mine.body.url)).body;
    expect(body).toContain("SUMMARY:Member's");
    expect(body).not.toContain("Owner's");
  });

  it("only a person signed in as themself manages a feed; the log never shows a token", async () => {
    const base = {
      actor: "usr_dev",
      actorType: "user" as const,
      orgId: "org_dev",
      role: "owner" as const,
      scopes: ["read", "write"] as ("read" | "write")[],
      person: "usr_dev",
      via: "dev" as const,
      permissions: {
        app: "quillpath",
        scope_id: "org_dev",
        role: "owner",
        permissions: ["records.read"],
      },
    };
    expect(ownFeedOnly(base)).toBe("usr_dev");
    for (const p of [
      { ...base, via: "org_key" as const, person: null, actorType: "api_key" as const },
      { ...base, via: "token" as const, actorType: "api_key" as const },
      { ...base, via: "oauth" as const, actorType: "mcp" as const },
    ])
      expect(() => ownFeedOnly(p)).toThrow(/person's own/);
    expect(maskCalendarPath(`/v1/calendar/org_dev/${"x".repeat(43)}.ics`)).toBe(
      "/v1/calendar/org_dev/***.ics",
    );
    expect(maskCalendarPath("/v1/calendar/feed")).toBe("/v1/calendar/feed");
  });

  it("folds long lines and escapes text (RFC 5545)", () => {
    const ics = icsOf(
      [
        {
          id: "int_1",
          type: "meeting",
          occurredAt: "2026-12-10T10:00:00.000Z",
          durationMin: 45,
          summary: `Çok uzun bir toplantı başlığı ${"ğ".repeat(60)}`,
          shared: true,
        },
      ],
      new Date("2026-12-04T00:00:00.000Z"),
      "https://quillpath.app/app",
    );
    expect(ics).toContain("DTSTART:20261210T100000Z");
    expect(ics).toContain("DTEND:20261210T104500Z");
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n /g, "")).toContain("ğ".repeat(60));
  });
});
