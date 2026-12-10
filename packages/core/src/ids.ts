export const ID_PREFIXES = {
  org: "org_",
  user: "usr_",
  company: "cmp_",
  person: "per_",
  deal: "deal_",
  interaction: "int_",
  suggestion: "sug_",
  event: "evt_",
  command: "cmd_",
  commitment: "cmt_",
  meeting: "mtg_",
  merge: "mrg_",
  job: "job_",
  webhook: "whk_",
  delivery: "whd_",
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

/** Prefixed id, e.g. `deal_0f3a...`. Stable, never reused. */
export function newId(kind: IdKind): string {
  return `${ID_PREFIXES[kind]}${crypto.randomUUID().replaceAll("-", "")}`;
}

/** Returns the kind of a prefixed id, or null if it has no known prefix or an empty body. */
export function idKind(id: string): IdKind | null {
  for (const kind of Object.keys(ID_PREFIXES) as IdKind[]) {
    const prefix = ID_PREFIXES[kind];
    if (id.startsWith(prefix) && id.length > prefix.length) return kind;
  }
  return null;
}

export function isId(kind: IdKind, id: string): boolean {
  return idKind(id) === kind;
}
