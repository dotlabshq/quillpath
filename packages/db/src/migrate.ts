// Applies the SQL migrations in packages/db/migrations (drizzle's migrator,
// which records applied files in `__drizzle_migrations`), then sets up the
// FTS5 search index if this SQLite build has FTS5. The index is optional:
// without it search falls back to substring matching on the `*_key` columns
// (checked on a real Flect database before each hosted release).

import type { Client } from "@libsql/client";
import { migrate as drizzleMigrate } from "drizzle-orm/libsql/migrator";
import { fileURLToPath } from "node:url";
import { internalsOf, type Database } from "./connect.ts";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

export interface MigrateResult {
  /** Whether full-text search is on. */
  search: "fts5" | "substring";
}

export async function migrate(
  db: Database,
  options: {
    migrationsFolder?: string;
    /** Set false to skip the FTS5 index (tests of the fallback). Default true. */
    search?: boolean;
  } = {},
): Promise<MigrateResult> {
  const internals = internalsOf(db);
  return internals.serialiseWrites(async () => {
    await drizzleMigrate(await internals.orm(), {
      migrationsFolder: options.migrationsFolder ?? MIGRATIONS_DIR,
    });
    const fts = options.search !== false && (await ensureSearchIndex(await internals.client()));
    return { search: fts ? "fts5" : "substring" };
  });
}

/**
 * Indexed text per record, from the normalised keys, so FTS and the fallback
 * match the same words. `name` is what a deal is found by through its company
 * or contact; `extra` (domain, email) finds only the record itself.
 */
const DOCS = [
  { table: "deals", type: "deal", name: "new.title_key", extra: "''", watch: "title_key" },
  {
    table: "companies",
    type: "company",
    name: "new.name_key",
    extra: "coalesce(lower(new.domain), '')",
    watch: "name_key, domain",
  },
  {
    table: "people",
    type: "person",
    name: "new.name_key",
    extra: "coalesce(new.email_key, '')",
    watch: "name_key, email_key",
  },
] as const;

/** Creates the FTS5 table, its triggers and its initial content. Returns false when FTS5 is missing. */
export async function ensureSearchIndex(client: Client): Promise<boolean> {
  const exists = await client.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'search_fts'",
  );
  if (exists.rows.length > 0) return true;
  const stmts: string[] = [
    `CREATE VIRTUAL TABLE search_fts USING fts5(
       org_id UNINDEXED, entity_type UNINDEXED, entity_id UNINDEXED, name, extra,
       tokenize = 'unicode61 remove_diacritics 2')`,
  ];
  for (const d of DOCS) {
    const del = `DELETE FROM search_fts WHERE entity_id = old.id AND entity_type = '${d.type}' AND org_id = old.org_id;`;
    const ins = `INSERT INTO search_fts (org_id, entity_type, entity_id, name, extra) VALUES (new.org_id, '${d.type}', new.id, ${d.name}, ${d.extra});`;
    stmts.push(
      `CREATE TRIGGER ${d.table}_fts_insert AFTER INSERT ON ${d.table} BEGIN ${ins} END`,
      `CREATE TRIGGER ${d.table}_fts_update AFTER UPDATE OF ${d.watch} ON ${d.table} BEGIN ${del} ${ins} END`,
      `CREATE TRIGGER ${d.table}_fts_delete AFTER DELETE ON ${d.table} BEGIN ${del} END`,
      `INSERT INTO search_fts (org_id, entity_type, entity_id, name, extra)
         SELECT org_id, '${d.type}', id, ${d.name.replaceAll("new.", "")}, ${d.extra.replaceAll("new.", "")} FROM ${d.table}`,
    );
  }
  try {
    await client.batch(stmts, "write");
    return true;
  } catch (error) {
    if (error instanceof Error && /no such module: fts5/i.test(error.message)) return false;
    throw error;
  }
}
