// Sample data for the mock adapter, taken from prototype/index.html and put in
// English. Dates are relative to the moment the store is created, so sheets age
// the same way whenever the app is opened. Content here is data, not UI copy:
// it does not go through i18n, as real records would not.

import type {
  Ball,
  Company,
  Deal,
  FieldMeta,
  Interaction,
  Person,
  Stage,
  Suggestion,
  SuggestionType,
  Teammate,
  Workspace,
} from "@quillpath/core";
import { startOfWeek } from "@quillpath/core";

export const ORG_TEAM = "org_kuzey";
export const ORG_PERSONAL = "org_personal";
export const ME = "usr_ada";

export const WORKSPACES: Workspace[] = [
  { id: ORG_TEAM, name: "Kuzey Ajans", memberCount: 4, role: "admin" },
  { id: ORG_PERSONAL, name: "Ada Yıldız", memberCount: 1, role: "admin" },
];

const ADA: Teammate = { id: ME, name: "Ada Yıldız", email: "ada@kuzey.example", role: "admin" };
const TEAM: Teammate[] = [
  ADA,
  { id: "usr_elif", name: "Elif", email: "elif@kuzey.example", role: "member" },
  { id: "usr_mert", name: "Mert", email: "mert@kuzey.example", role: "member" },
  { id: "usr_zeynep", name: "Zeynep", email: "zeynep@kuzey.example", role: "member" },
];

export interface SeedData {
  teammates: Teammate[];
  companies: Company[];
  people: Person[];
  deals: Deal[];
  interactions: Interaction[];
  suggestions: Suggestion[];
  fieldMeta: FieldMeta[];
}

type TimelineSeed = [
  daysAgo: number,
  type: "email" | "meeting",
  summary: string,
  dir?: "in" | "out",
];

interface DealSeed {
  title: string;
  contact: string;
  stage: Stage;
  value: number | null; // whole USD
  next: string;
  days: number; // since last contact, and how long the ball has been where it is
  why?: string;
  timeline?: TimelineSeed[];
  ball?: Ball | null;
  owner?: string;
}

const MAIN: DealSeed[] = [
  {
    title: "Pinecrest Dental",
    contact: "Laura Kim",
    stage: "new",
    value: null,
    next: "Reply to the request",
    days: 0,
    why: "This morning's email asked for a price for the clinic website.",
    timeline: [[0, "email", "Laura asked for a price for the clinic website", "in"]],
  },
  {
    title: "Lumen Tutoring",
    contact: "Aiko Tanaka",
    stage: "new",
    value: null,
    next: "Set up an intro meeting",
    days: 1,
    why: "Maya Chen sent an introduction yesterday; there is no meeting yet.",
    timeline: [[1, "email", "Maya Chen sent an introduction", "in"]],
    owner: "usr_elif",
  },
  {
    title: "Northwind Studio",
    contact: "Maya Chen",
    stage: "talking",
    value: 8500,
    next: "Send the proposal by Thursday",
    days: 4,
    why: "Discovery meeting on Friday. In the meeting you promised a proposal by Thursday.",
    timeline: [
      [4, "meeting", "Discovery meeting, 45 min"],
      [7, "email", "Maya wrote about a site redesign", "in"],
    ],
  },
  {
    title: "Orbit Health",
    contact: "Daniel Okafor",
    stage: "talking",
    value: null,
    next: "Meeting today at 14:30: phase 2",
    days: 8,
    why: "Daniel asked for a meeting about phase 2 eight days ago. It is on the calendar today.",
    timeline: [
      [8, "email", "Daniel asked for a meeting about phase 2", "in"],
      [27, "meeting", "Phase 1 kick-off meeting"],
    ],
  },
  {
    title: "Halden Legal",
    contact: "Jonas Weber",
    stage: "proposal",
    value: 12400,
    next: "Follow up on the proposal",
    days: 6,
    why: "The proposal went out by email six days ago with no reply.",
    timeline: [
      [6, "email", "Proposal sent: brand refresh", "out"],
      [11, "meeting", "Scope meeting, 60 min"],
      [14, "email", "Jonas described what they need", "in"],
    ],
    ball: "theirs",
  },
  {
    title: "Kestrel Labs",
    contact: "Sofia Marin",
    stage: "proposal",
    value: 11000,
    next: "Check it is still alive",
    days: 19,
    why: "Proposal sent 21 days ago. Last reply 19 days ago; the two emails since are unanswered.",
    timeline: [
      [19, "email", "Sofia: “I'll talk to the team and get back to you”", "in"],
      [21, "email", "Proposal sent: product site", "out"],
    ],
    ball: "theirs",
  },
  {
    title: "Fernhill Architects",
    contact: "Tom Lindqvist",
    stage: "won",
    value: 9450,
    next: "Kick-off meeting on Thursday",
    days: 1,
    why: "Tom accepted the proposal yesterday and the kick-off is on the calendar.",
    timeline: [
      [1, "email", "Tom: “The proposal works, let's start”", "in"],
      [1, "meeting", "Kick-off meeting booked"],
    ],
    ball: "done",
  },
];

const CYCLE = ["usr_elif", "usr_mert", ME, "usr_zeynep"];

const EXTRA: [string, string, Stage, number | null, string, number, Ball?][] = [
  ["Alder & Finch", "Nora Patel", "new", null, "Reply to the intro email", 2],
  ["Bluebird Yoga", "Elena Rossi", "talking", 3200, "Send sample work", 5],
  ["Corvid Analytics", "Marcus Lee", "proposal", 18500, "Send the revised proposal", 3],
  ["Dovetail Homes", "Hannah Schmidt", "talking", null, "Set up a second meeting", 9],
  ["Ember Roasters", "Luis Ortega", "won", 6400, "Send the contract", 2],
  ["Foxglove Press", "Imani Brooks", "proposal", 7800, "Waiting for a reply", 12, "theirs"],
  ["Granite Fitness", "Oskar Nystrom", "new", null, "Reply to the request", 0],
  ["Harbor Vet Clinic", "Yuki Sato", "lost", 5200, "", 34],
  ["Ivory Lane Bridal", "Chloe Martin", "talking", 4100, "Share a price range", 7],
  ["Juniper Robotics", "Arjun Mehta", "proposal", 24000, "Answer the technical questions", 1],
  ["Kite Education", "Fatima Rahman", "won", 13200, "Confirm the start date", 4, "done"],
  ["Larkspur Hotels", "Pedro Alves", "lost", 16000, "", 41],
  ["Mosswood Brewing", "Greta Jensen", "talking", null, "Discovery meeting on Friday", 3, "theirs"],
  ["Nimbus Payroll", "Samuel Osei", "new", null, "Thank them for the introduction", 1],
];

const PERSONAL: [string, string, Stage, number | null, string, number, Ball?][] = [
  ["Quill & Co", "Rosa Diaz", "talking", 2400, "Send the sample copy", 2],
  ["Tidewater Books", "Ben Carter", "proposal", 3900, "Waiting for a reply", 5, "theirs"],
  ["Sable Studio", "Mina Park", "new", null, "Reply to the request", 0],
];

const SUGGESTIONS: [string, SuggestionType, string, (string | undefined)?, string[]?][] = [
  [
    "northwindstudio",
    "follow_up",
    "You promised Maya a proposal by Thursday. A follow-up is ready.",
    "Hi Maya,\n\nThanks for Friday's call. As we discussed, I'll send the scope and price by Thursday.\n\nIf you can share access to the current site's analytics, I can make the proposal more precise.\n\nBest",
  ],
  [
    "haldenlegal",
    "follow_up",
    "The proposal has had no reply for 6 days. A short reminder is ready.",
    "Hi Jonas,\n\nIs there anything in last week's proposal you'd like to change? Happy to go through it on a 15-minute call.\n\nBest regards",
  ],
  [
    "orbithealth",
    "meeting_brief",
    "You meet Daniel at 14:30. The brief is ready.",
    undefined,
    [
      "Daniel Okafor, product director. He makes the decision.",
      "Phase 1 is on schedule; he said he is happy in two emails.",
      "Ask today: written scope approval for phase 2 and a start date.",
    ],
  ],
  ["kestrellabs", "stale_proposal", "No word for 19 days. Is this still alive?"],
  [
    "pinecrestdental",
    "confirm_deal",
    "I found a new request and added it as a deal. Is that right?",
  ],
];

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const DAY = 86_400_000;

function defaultBall(stage: Stage): Ball | null {
  return stage === "lost" ? null : "mine";
}

function build(
  now: Date,
  seeds: DealSeed[],
  teammates: Teammate[],
  suggestions: typeof SUGGESTIONS,
): SeedData {
  const ago = (days: number, hour = 9) => {
    const d = new Date(now.getTime() - days * DAY);
    d.setUTCHours(Math.min(hour, now.getUTCHours()), 0, 0, 0);
    return d.toISOString();
  };
  const daysSinceMonday = Math.floor((now.getTime() - startOfWeek(now).getTime()) / DAY);
  const out: SeedData = {
    teammates,
    companies: [],
    people: [],
    deals: [],
    interactions: [],
    suggestions: [],
    fieldMeta: [],
  };

  for (const s of seeds) {
    const key = slug(s.title);
    const domain = `${key}.example`;
    const companyId = `cmp_${key}`;
    const personId = `per_${key}`;
    const dealId = `deal_${key}`;
    out.companies.push({ id: companyId, name: s.title, domain, website: `https://${domain}` });
    out.people.push({
      id: personId,
      companyId,
      name: s.contact,
      email: `${slug(s.contact.split(" ")[0] ?? s.contact)}@${domain}`,
    });
    const ball = s.ball === undefined ? defaultBall(s.stage) : s.ball;
    // A sheet in Done is shown only for the current week; keep the samples in it.
    const waitDays = ball === "done" ? Math.min(s.days, daysSinceMonday) : s.days;
    const timeline = s.timeline ?? [[s.days, "email", "Latest email", "in"]];
    const deal: Deal = {
      id: dealId,
      title: s.title,
      companyId,
      primaryPersonId: personId,
      stage: s.stage,
      ball,
      waitingSince: ago(waitDays),
      lastContactAt: ago(s.days),
      createdAt: ago(Math.max(...timeline.map((t) => t[0]), s.days) + 1),
      source: "gmail",
    };
    if (s.owner) deal.ownerId = s.owner;
    if (s.next) deal.nextStep = s.next;
    if (s.value !== null) deal.value = { minor: s.value * 100, currency: "USD" };
    out.deals.push(deal);

    timeline.forEach(([days, type, summary, dir], i) => {
      const interaction: Interaction = {
        id: `int_${key}_${i}`,
        dealId,
        type,
        occurredAt: ago(days, 10 - i),
        summary,
        sourceRef: type === "email" ? `gmail:msg_${key}_${i}` : `gcal:evt_${key}_${i}`,
        shared: true,
      };
      if (dir) interaction.direction = dir;
      out.interactions.push(interaction);
    });

    out.fieldMeta.push({
      entityId: dealId,
      field: "stage",
      source: "system",
      confidence: 0.86,
      sourceRef: `int_${key}_0`,
      reason: s.why ?? "Taken from the latest correspondence.",
      locked: false,
    });
  }

  suggestions.forEach(([key, type, summary, draft, brief], i) => {
    const deal = out.deals.find((d) => d.id === `deal_${key}`);
    if (!deal) return;
    const payload: Suggestion["payload"] = { summary };
    if (draft) payload.draft = draft;
    if (brief) payload.brief = brief;
    out.suggestions.push({
      id: `sug_${key}_${type}`,
      dealId: deal.id,
      userId: ME,
      type,
      payload,
      evidence: out.interactions
        .filter((x) => x.dealId === deal.id)
        .slice(0, 2)
        .map((x) => ({ label: x.summary, ...(x.sourceRef ? { sourceRef: x.sourceRef } : {}) })),
      confidence: 0.9 - i * 0.03,
      status: "open",
      edited: false,
      createdAt: ago(0, 7),
    });
  });

  return out;
}

function fromTuples(
  rows: [string, string, Stage, number | null, string, number, Ball?][],
): DealSeed[] {
  return rows.map(([title, contact, stage, value, next, days, ball]) => {
    const s: DealSeed = { title, contact, stage, value, next, days };
    if (ball) s.ball = ball;
    return s;
  });
}

export function seedFor(orgId: string, now: Date): SeedData {
  if (orgId === ORG_PERSONAL) {
    const seeds = fromTuples(PERSONAL).map((s) => ({ ...s, owner: ME }));
    return build(now, seeds, [ADA], []);
  }
  const seeds = [...MAIN, ...fromTuples(EXTRA)].map((s, i) => ({
    ...s,
    owner: s.owner ?? (i < MAIN.length ? ME : (CYCLE[(i - MAIN.length) % CYCLE.length] ?? ME)),
  }));
  return build(now, seeds, TEAM, SUGGESTIONS);
}
