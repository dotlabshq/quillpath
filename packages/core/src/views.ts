// Read shapes the screens consume: what the REST API returns (B4) and what the
// web app's mock adapter returns today. Records are expanded where a screen
// would otherwise need a second request.

import type {
  Ball,
  Company,
  Deal,
  DomainEvent,
  FieldMeta,
  Interaction,
  Person,
  Stage,
  Suggestion,
  Teammate,
} from "./types.js";

/** A deal with the names a row or a sheet shows. */
export interface DealSummary extends Deal {
  companyName?: string;
  contactName?: string;
}

export interface DealDetail extends DealSummary {
  company?: Company;
  person?: Person;
  /** Provenance and locks, per field of the deal, its company and its person. */
  fieldMeta: FieldMeta[];
  /** Newest first. Undone commands are left out. */
  timeline: TimelineEntry[];
  /** From the deal's meeting-brief suggestion, if there is one. */
  brief?: string[];
}

export type TimelineEntry =
  | { kind: "interaction"; id: string; at: string; interaction: Interaction }
  | { kind: "event"; id: string; at: string; event: DomainEvent; actorName?: string };

export type DeskScope = "mine" | "team";

export interface Desk {
  piles: Record<Ball, DealSummary[]>;
  /** For the delegate targets: how many sheets in Mine each teammate owns. */
  teammates: { teammate: Teammate; mineCount: number }[];
}

export type DealSortKey = "title" | "stage" | "value" | "nextStep" | "lastContact";

export interface DealListQuery {
  scope: DeskScope;
  stage?: Stage;
  /** Free-text filter over title, company, contact and next step. */
  q?: string;
  sort?: DealSortKey;
  dir?: "asc" | "desc";
  cursor?: string;
  limit?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  /** Opaque. Absent at the end. */
  nextCursor?: string;
  prevCursor?: string;
  /** 0-based index of the first item, for "1–8 of 21". */
  offset: number;
}

export interface DealList extends Page<DealSummary> {
  /** In scope, before the stage and text filters. */
  stageCounts: Record<Stage | "all", number>;
}

/** A meeting on the desk's day strip (decision 77). */
export interface MeetingView {
  id: string;
  dealId: string;
  dealTitle: string;
  companyName?: string;
  /** When it starts (ISO). */
  at: string;
  durationMin: number;
  title: string;
}

export interface SearchHit {
  kind: "deal" | "person";
  dealId: string;
  label: string;
  sub?: string;
  stage: Stage;
}

export interface SuggestionView extends Suggestion {
  dealTitle?: string;
}

/**
 * accept: the suggestion's main action (send the follow-up, open the brief, still alive, confirm).
 * later: snooze until tomorrow.
 * reject: the negative answer (stale proposal: lost; new deal: not a deal; others: dismiss).
 */
export type SuggestionVerb = "accept" | "later" | "reject";

/** Another system's id for one of our records. */
export interface ExternalIdView {
  system: string;
  externalId: string;
}

/** A company or person with its provenance, locks and external ids. */
export type RecordDetail<T> = T & { fieldMeta: FieldMeta[]; externalIds: ExternalIdView[] };
export type CompanyDetail = RecordDetail<Company>;
export type PersonDetail = RecordDetail<Person>;

/** The record another system's id names. */
export type LookupResult =
  | { entityType: "company"; id: string; record: Company }
  | { entityType: "person"; id: string; record: Person }
  | { entityType: "deal"; id: string; record: DealSummary };

/** Every write returns the command it was recorded under; undo takes it. */
export interface MutationResult {
  commandId: string;
  /** The deal the command touched, when there is one. */
  dealId?: string;
  /** Locked fields a system write left alone (invariant 2). */
  skipped?: string[];
  /** The meeting a schedule command created. */
  meetingId?: string;
}
