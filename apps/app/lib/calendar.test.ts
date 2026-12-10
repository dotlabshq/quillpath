import { describe, expect, it } from "vitest";
import { googleCalendarHref, icsFor } from "./calendar";

const m = {
  id: "int_1",
  title: "Meeting: Pilot, Acme; v2",
  at: "2026-11-14T07:00:00.000Z",
  durationMin: 30,
};

describe("add to calendar", () => {
  it("writes an .ics event with escaped text and the meeting's start and end", () => {
    const ics = icsFor(m, new Date("2026-11-12T10:00:00Z"));
    expect(ics).toContain("DTSTART:20261114T070000Z\r\n");
    expect(ics).toContain("DTEND:20261114T073000Z\r\n");
    expect(ics).toContain("SUMMARY:Meeting: Pilot\\, Acme\\; v2\r\n");
    expect(ics).toContain("UID:int_1@quillpath");
  });

  it("links Google Calendar's add-event page with the same times", () => {
    const url = new URL(googleCalendarHref(m));
    expect(url.host).toBe("calendar.google.com");
    expect(url.searchParams.get("dates")).toBe("20261114T070000Z/20261114T073000Z");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
  });
});
