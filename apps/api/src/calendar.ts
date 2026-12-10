// A person's private calendar feed (.ics, decision 91): quillpath's meetings on the deals they
// own, for Google, Outlook or Apple Calendar to subscribe to. One way only: quillpath writes
// no calendar and reads none.
//
//   GET    /v1/calendar/feed    whether the caller has a feed
//   POST   /v1/calendar/feed    a new address (replaces the old one, which stops working)
//   DELETE /v1/calendar/feed    no feed
//   GET    /v1/calendar/<org>/<token>.ics   the feed itself, no sign-in: the token is the key
//
// The token is 32 random bytes; only its sha-256 is stored, so the address is shown once. The
// feed answers 404 for anything it does not know, without saying why. The access log masks the
// token (main.ts). Only a person signed in as themself manages their feed: never a key or an agent.

import { createHash, randomBytes } from "node:crypto";
import type { Interaction } from "@quillpath/core";
import { forOrg, type Database } from "@quillpath/db";
import type { Hono } from "hono";
import { HttpError } from "./errors.ts";
import { authorize, type AppEnv, type Principal } from "./principal.ts";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ORG = /^[A-Za-z0-9_.:-]{1,128}$/;
const PAST_DAYS = 30;
const AHEAD_DAYS = 180;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The feed's path, from the api's own mount: /v1/calendar/<org>/<token>.ics */
export const feedPath = (orgId: string, token: string) =>
  `/v1/calendar/${encodeURIComponent(orgId)}/${token}.ics`;

/** The access log's view of a path: a feed's token never reaches the log. */
export function maskCalendarPath(path: string): string {
  return path.replace(/^(\/v1\/calendar\/[^/]+\/)[^/]+\.ics$/, "$1***.ics");
}

export function ownFeedOnly(p: Principal): string {
  if (p.actorType !== "user" || !p.person || (p.via !== "jwt" && p.via !== "dev"))
    throw new HttpError("forbidden", "A calendar feed is a person's own; sign in as yourself");
  const read = authorize(p, "records.read");
  if (!read.ok) throw new HttpError("forbidden", read.message);
  return p.person;
}

/** Text as an iCalendar value: backslash, semicolon, comma and line breaks escaped. */
function text(v: string): string {
  return v
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Lines longer than 75 octets are folded (RFC 5545 3.1). */
function fold(line: string): string {
  const out: string[] = [];
  let rest = Buffer.from(line, "utf8");
  while (rest.length > 75) {
    let cut = 75;
    while (cut > 0 && (rest[cut]! & 0xc0) === 0x80) cut--; // never inside a UTF-8 sequence
    out.push(rest.subarray(0, cut).toString("utf8"));
    rest = Buffer.concat([Buffer.from(" "), rest.subarray(cut)]);
  }
  out.push(rest.toString("utf8"));
  return out.join("\r\n");
}

const stamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

export function icsOf(meetings: readonly Interaction[], now: Date, appUrl: string): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//quillpath//calendar feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:quillpath",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const m of meetings) {
    const start = new Date(m.occurredAt);
    const end = new Date(start.getTime() + (m.durationMin ?? 30) * 60_000);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${m.id}@quillpath`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${text(m.summary || "Meeting")}`,
      `DESCRIPTION:${text(`Open in quillpath: ${appUrl}`)}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export interface CalendarOptions {
  db: Database;
  /** quillpath's public origin (APP_PUBLIC_URL); else the request's own. */
  publicUrl?: string;
  now?: () => Date;
}

/** The feed itself: mounted before authentication. */
export function mountCalendarFeed(app: Hono<AppEnv>, options: CalendarOptions): void {
  const now = options.now ?? (() => new Date());
  app.get("/v1/calendar/:org/:file", async (c) => {
    const org = c.req.param("org");
    const file = c.req.param("file");
    const token = file.endsWith(".ics") ? file.slice(0, -4) : "";
    const notFound = () => c.text("Not found", 404);
    if (!ORG.test(org) || !TOKEN.test(token)) return notFound();
    const store = forOrg(options.db, org);
    const userId = await store.calendarFeeds.userForToken(sha256(token));
    if (!userId) return notFound();
    const at = now();
    const from = new Date(at.getTime() - PAST_DAYS * 86_400_000).toISOString();
    const to = new Date(at.getTime() + AHEAD_DAYS * 86_400_000).toISOString();
    const mine: Interaction[] = [];
    for (const m of await store.meetingsBetween(from, to)) {
      if (!m.dealId) continue;
      const deal = await store.get("deal", m.dealId);
      if (deal?.ownerId === userId) mine.push(m);
    }
    const base = (options.publicUrl || new URL(c.req.url).origin).replace(/\/+$/, "");
    return c.body(icsOf(mine, at, `${base}/app`), 200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300",
      "Content-Disposition": 'inline; filename="quillpath.ics"',
    });
  });
}

/** The person's own feed: mounted after authentication. */
export function mountCalendarSettings(app: Hono<AppEnv>, options: CalendarOptions): void {
  app.get("/v1/calendar/feed", async (c) => {
    const p = c.get("principal");
    const user = ownFeedOnly(p);
    const feed = await forOrg(options.db, p.orgId).calendarFeeds.forUser(user);
    return c.json(feed ? { active: true, createdAt: feed.createdAt } : { active: false });
  });
  app.post("/v1/calendar/feed", async (c) => {
    const p = c.get("principal");
    const user = ownFeedOnly(p);
    const token = randomBytes(32).toString("base64url");
    await forOrg(options.db, p.orgId).calendarFeeds.set(user, sha256(token));
    const base = (options.publicUrl || new URL(c.req.url).origin).replace(/\/+$/, "");
    // Shown once: only its hash is kept.
    return c.json({ url: `${base}${feedPath(p.orgId, token)}` }, 201);
  });
  app.delete("/v1/calendar/feed", async (c) => {
    const p = c.get("principal");
    const user = ownFeedOnly(p);
    await forOrg(options.db, p.orgId).calendarFeeds.remove(user);
    return c.json({ active: false });
  });
}
