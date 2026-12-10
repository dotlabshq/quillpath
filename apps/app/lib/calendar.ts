// "Add to calendar" for a meeting quillpath scheduled (decision 77): an .ics file the person
// opens with their calendar app, or Google Calendar's own add-event page. Nothing is written to
// a calendar and nobody is invited from here; the person adds it themselves.

export interface CalendarMeeting {
  id: string;
  title: string;
  /** ISO start. */
  at: string;
  durationMin: number;
  details?: string;
}

/** 20261114T070000Z */
function stamp(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** RFC 5545 text: backslash, semicolon, comma and newlines escaped. */
function text(v: string): string {
  return v
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function ends(m: CalendarMeeting): Date {
  return new Date(new Date(m.at).getTime() + m.durationMin * 60_000);
}

export function icsFor(m: CalendarMeeting, now: Date = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//quillpath//meetings//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${m.id}@quillpath`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(new Date(m.at))}`,
    `DTEND:${stamp(ends(m))}`,
    `SUMMARY:${text(m.title)}`,
    ...(m.details ? [`DESCRIPTION:${text(m.details)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}

export function icsHref(m: CalendarMeeting): string {
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(icsFor(m))}`;
}

export function googleCalendarHref(m: CalendarMeeting): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: m.title,
    dates: `${stamp(new Date(m.at))}/${stamp(ends(m))}`,
    ...(m.details ? { details: m.details } : {}),
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}
