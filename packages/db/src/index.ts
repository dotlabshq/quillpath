// packages/db: the only code that touches the database (invariant 1).
// Exports an opaque handle and the tenant-scoped door; nothing here runs a
// query without an org id.

export {
  DEFAULT_DATABASE_URL,
  close,
  connect,
  type ConnectOptions,
  type Database,
} from "./connect.ts";
export { MIGRATIONS_DIR, migrate, type MigrateResult } from "./migrate.ts";
export {
  forOrg,
  orgsWithActiveWebhooks,
  type Commitment,
  type Job,
  type Meeting,
  type MergeCandidate,
  type OrgDb,
} from "./org.ts";
