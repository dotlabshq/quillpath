// Input schemas for every service call. REST routes and MCP tools are built
// from these (architecture §4), so a field added here appears on every surface.
// Inputs are parsed, never trusted: services call `parse()` themselves.

import { z } from "zod";
import { ServiceError } from "./errors.js";
import { ID_PREFIXES, type IdKind } from "./ids.js";
import { STAGES } from "./list.js";

const opt = <T extends z.ZodType>(schema: T) => schema.exactOptional();

export const idOf = (kind: IdKind) =>
  z
    .string()
    .min(ID_PREFIXES[kind].length + 1)
    .max(64)
    .startsWith(ID_PREFIXES[kind], { message: `Expected a ${kind} id (${ID_PREFIXES[kind]}...)` });

/** Teammate ids are baseworks user ids: opaque strings, not always usr_ prefixed. */
export const userIdSchema = z.string().min(1).max(128);

export const stageSchema = z
  .enum(STAGES as [string, ...string[]])
  .transform((s) => s as (typeof STAGES)[number]);
export const ballSchema = z.enum(["mine", "theirs", "done"]);
export const scopeSchema = z.enum(["mine", "team"]);
export const sortKeySchema = z.enum(["title", "stage", "value", "nextStep", "lastContact"]);

const text = (max: number) => z.string().max(max);
const nullableText = (max: number) => opt(text(max).nullable());

export const moneySchema = z.object({
  minor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, "ISO 4217 code, upper case")
    .transform((c) => c),
});

const isoDate = z.iso.datetime({ offset: true });

// ---- reads -------------------------------------------------------------------

/** Without a scope, reads cover the whole team: an org key has no "mine" (decision 49). */
const scopeOrTeam = scopeSchema.default("team");

export const deskInput = z.object({ scope: scopeOrTeam });

export const DEFAULT_PAGE_SIZE = 8;
export const MAX_PAGE_SIZE = 100;

export const listDealsInput = z.object({
  scope: scopeOrTeam,
  stage: opt(stageSchema),
  q: opt(text(200)),
  sort: opt(sortKeySchema),
  dir: opt(z.enum(["asc", "desc"])),
  cursor: opt(text(1000)),
  limit: opt(z.number().int().min(1).max(MAX_PAGE_SIZE)),
});

export const dealIdInput = z.object({ id: idOf("deal") });

export const searchInput = z.object({ q: text(200) });

export const eventsSinceInput = z.object({
  since: z.number().int().min(0),
  limit: opt(z.number().int().min(1).max(500)),
});

// ---- writes ------------------------------------------------------------------

export const companyPatchSchema = z
  .object({
    name: nullableText(200),
    domain: nullableText(253),
    website: nullableText(500),
    taxId: nullableText(64),
    country: nullableText(100),
    address: nullableText(500),
  })
  .strict();

export const personPatchSchema = z
  .object({
    name: nullableText(200),
    email: nullableText(320),
    phone: nullableText(64),
    role: nullableText(200),
  })
  .strict();

export const dealPatchSchema = z.object({
  title: opt(text(200)),
  stage: opt(stageSchema),
  ball: opt(ballSchema.nullable()),
  ownerId: opt(userIdSchema.nullable()),
  nextStep: nullableText(500),
  value: opt(moneySchema.nullable()),
  lastContactAt: opt(isoDate.nullable()),
});

export const createDealInput = z.object({
  title: text(200),
  companyName: opt(text(200)),
  contactName: opt(text(200)),
  ownerId: opt(userIdSchema),
});

/** A record's id in the contact directory (decision 75); null takes it off the deal. */
const directoryRef = z.string().trim().min(1).max(128).nullable();

export const updateDealInput = dealPatchSchema
  .extend({
    id: idOf("deal"),
    company: opt(companyPatchSchema),
    person: opt(personPatchSchema),
    /** Puts this directory company on the deal (null: no company). */
    companyDirectoryId: opt(directoryRef),
    /** Puts this directory person on the deal as its contact (null: no contact). */
    personDirectoryId: opt(directoryRef),
  })
  .strict();

export const moveBallInput = z.object({ id: idOf("deal"), ball: ballSchema });
export const assignOwnerInput = z.object({ id: idOf("deal"), ownerId: userIdSchema });
export const addNoteInput = z.object({
  id: idOf("deal"),
  text: z.string().trim().min(1).max(5000),
});
export const logContactInput = dealIdInput;

/** Puts a meeting on a deal (decision 77): the sheet goes to Theirs with a next step. */
export const scheduleMeetingInput = z.object({
  id: idOf("deal"),
  /** When it starts, with an offset; the client picks the day and the time. */
  at: isoDate,
  durationMin: opt(z.number().int().min(5).max(600)),
  title: opt(text(200)),
  /** The next step to show, in the person's language; a plain default without it. */
  nextStep: opt(text(500)),
});

const mailAddress = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  name: opt(text(200)),
});

/**
 * One mail message from the organization's shared mailbox, as a connector read it (decision 83).
 * `text` is used to make a short summary and is not stored.
 */
export const ingestMessageInput = z.object({
  /** The Message-ID header, without angle brackets: what makes a second delivery a no-op. */
  messageId: z.string().trim().min(1).max(500),
  inReplyTo: opt(z.string().trim().min(1).max(500)),
  references: opt(z.array(z.string().trim().min(1).max(500)).max(50)),
  from: mailAddress,
  to: z.array(mailAddress).max(100).default([]),
  cc: z.array(mailAddress).max(100).default([]),
  subject: z.string().trim().max(500).default(""),
  /** When it was sent, with an offset. */
  date: isoDate,
  text: opt(z.string().max(200_000)),
});

/** Changes a scheduled meeting: its time, length or title, and the deal's next step with it. */
export const updateMeetingInput = z.object({
  id: idOf("interaction"),
  at: opt(isoDate),
  durationMin: opt(z.number().int().min(5).max(600)),
  title: opt(text(200)),
  nextStep: opt(text(500)),
});

/** Takes a scheduled meeting off its deal. */
export const cancelMeetingInput = z.object({ id: idOf("interaction") });

/** Meetings in a window of at most 62 days (the desk asks for the next seven). */
export const listMeetingsInput = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => Date.parse(v.to) > Date.parse(v.from), { message: "to must be after from" })
  .refine((v) => Date.parse(v.to) - Date.parse(v.from) <= 62 * 86_400_000, {
    message: "At most 62 days",
  });

export const actOnSuggestionInput = z.object({
  id: idOf("suggestion"),
  verb: z.enum(["accept", "later", "reject"]),
  draft: opt(text(10_000)),
});

export const undoInput = z.object({ commandId: idOf("command") });

// ---- webhooks (REST only, an admin) ---------------------------------------------------

/** `*`, `deal.*` or an exact action such as `deal.created`. */
const eventPattern = z
  .string()
  .regex(/^(\*|[a-z_]+\.(\*|[a-z_]+))$/, "An action (deal.created), a family (deal.*) or *");

const webhookUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((u) => {
    try {
      const p = new URL(u).protocol;
      return p === "https:" || p === "http:";
    } catch {
      return false;
    }
  }, "An http(s) URL");

export const createWebhookInput = z.strictObject({
  url: webhookUrl,
  /** Empty or absent: every event. */
  events: opt(z.array(eventPattern).max(50)),
  description: opt(z.string().trim().max(200)),
});

export const updateWebhookInput = z.strictObject({
  id: idOf("webhook"),
  url: opt(webhookUrl),
  events: opt(z.array(eventPattern).max(50)),
  description: opt(z.string().trim().max(200).nullable()),
  /** false turns it off; true turns it on again and resets its failure count. */
  enabled: opt(z.boolean()),
});

export const webhookIdInput = z.object({ id: idOf("webhook") });

export const webhookDeliveriesInput = z.object({
  id: idOf("webhook"),
  limit: opt(z.number().int().min(1).max(100)),
});

/** iam token ids are opaque (UUIDs today). */

// ---- batch upsert by external id -------------------------------------------------

export const externalRefSchema = z.object({
  system: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_.-]*$/, "lower-case system name, e.g. hubspot"),
  id: z.string().min(1).max(256),
});

/** Where a system write's values came from (invariant 3). Ignored for human, API and MCP writes. */
export const provenanceSchema = z.object({
  sourceRef: opt(text(500)),
  confidence: opt(z.number().min(0).max(1)),
  reason: opt(text(300)),
});

const MAX_BATCH = 100;

export const upsertCompaniesInput = z.object({
  items: z
    .array(companyPatchSchema.extend({ external: externalRefSchema }))
    .min(1)
    .max(MAX_BATCH),
  provenance: opt(provenanceSchema),
});

// By id (quillpath's cmp_…/per_… without the contact directory, the directory's ids with it,
// as get_deal shows them) or by another system's id.
const recordRef = (kind: "company" | "person") =>
  z.union([
    z.object({
      id: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .describe(`The ${kind}'s id, as get_deal and search show it`),
    }),
    z.object({ external: externalRefSchema }),
  ]);

export const upsertPeopleInput = z.object({
  items: z
    .array(
      personPatchSchema.extend({ external: externalRefSchema, company: opt(recordRef("company")) }),
    )
    .min(1)
    .max(MAX_BATCH),
  provenance: opt(provenanceSchema),
});

export const upsertDealsInput = z.object({
  items: z
    .array(
      dealPatchSchema.extend({
        external: externalRefSchema,
        source: opt(text(64)),
        company: opt(recordRef("company")),
        person: opt(recordRef("person")),
      }),
    )
    .min(1)
    .max(MAX_BATCH),
  provenance: opt(provenanceSchema),
});

export const idempotencyKeySchema = z.string().min(1).max(255);

// ---- records by id or external id ------------------------------------------------

// A company or person id: quillpath's own (cmp_…, per_…) without the contact directory, the
// directory's ids with it (decision 76), so the schema takes either.
const recordId = z.string().trim().min(1).max(128);
export const companyIdInput = z.object({ id: recordId });
export const personIdInput = z.object({ id: recordId });

export const lookupExternalInput = z.object({
  entityType: z.enum(["company", "person", "deal"]),
  system: externalRefSchema.shape.system,
  externalId: externalRefSchema.shape.id,
});

// ---- suggestions raised by an agent ------------------------------------------------

export const suggestionTypeSchema = z.enum([
  "follow_up",
  "stale_proposal",
  "meeting_brief",
  "question",
  "confirm_deal",
]);

/**
 * An agent proposes; a person decides (invariant 4). Raising never changes the
 * deal and never sends anything: accepting is the person's `actOnSuggestion`.
 */
export const raiseSuggestionInput = z.object({
  type: suggestionTypeSchema,
  /** Required for every type but `question`. */
  dealId: opt(idOf("deal")),
  /** Who decides. Default: the deal's owner, else the caller when the caller is a person. */
  userId: opt(userIdSchema),
  summary: z.string().trim().min(1).max(300),
  draft: opt(text(10_000)),
  brief: opt(z.array(text(500)).min(1).max(20)),
  evidence: opt(
    z
      .array(z.object({ label: z.string().trim().min(1).max(300), sourceRef: opt(text(500)) }))
      .max(10),
  ),
  confidence: z.number().min(0).max(1),
});

export type DeskInput = z.infer<typeof deskInput>;
export type ListDealsInput = z.infer<typeof listDealsInput>;
export type CompanyPatch = z.infer<typeof companyPatchSchema>;
export type PersonPatch = z.infer<typeof personPatchSchema>;
export type CreateDealInput = z.infer<typeof createDealInput>;
export type UpdateDealInput = z.infer<typeof updateDealInput>;
export type DealEdit = Omit<UpdateDealInput, "id">;
export type ActOnSuggestionInput = z.infer<typeof actOnSuggestionInput>;
export type ExternalRef = z.infer<typeof externalRefSchema>;
export type Provenance = z.infer<typeof provenanceSchema>;
export type UpsertCompaniesInput = z.infer<typeof upsertCompaniesInput>;
export type UpsertPeopleInput = z.infer<typeof upsertPeopleInput>;
export type UpsertDealsInput = z.infer<typeof upsertDealsInput>;
export type EventsSinceInput = z.infer<typeof eventsSinceInput>;
export type LookupExternalInput = z.infer<typeof lookupExternalInput>;
export type RaiseSuggestionInput = z.infer<typeof raiseSuggestionInput>;

/** Parses with a schema and turns failures into `ServiceError("invalid")` with field paths. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issues = result.error.issues.map((i) => ({
    path: i.path.map(String).join("."),
    message: i.message,
  }));
  throw new ServiceError(
    "invalid",
    issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; "),
    issues,
  );
}
