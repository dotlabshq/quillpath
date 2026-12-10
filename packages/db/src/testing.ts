// Test helpers: a migrated database in a fresh temporary file. libsql's
// `:memory:` is a single connection that an open transaction holds, so tests
// use files, as production does.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { close, connect, type Database } from "./connect.ts";
import { migrate } from "./migrate.ts";

export interface TempDatabase {
  db: Database;
  url: string;
  cleanup(): void;
}

export async function openTempDatabase(options: { search?: boolean } = {}): Promise<TempDatabase> {
  const dir = mkdtempSync(join(tmpdir(), "quillpath-db-"));
  const url = `file:${join(dir, "test.db")}`;
  const db = await connect({ url, flect: false });
  await migrate(db, { search: options.search ?? true });
  return {
    db,
    url,
    cleanup() {
      close(db);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
