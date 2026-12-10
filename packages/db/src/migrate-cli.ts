// `pnpm db:migrate`: applies migrations to DATABASE_URL (default
// file:./.data/quillpath.db, relative to where it is run), or to the Flect
// binding when FLECT_BROKER_URL is set. Runs on Node's type stripping, so it
// imports only modules free of the workspace's TypeScript packages.

import { close, connect } from "./connect.ts";
import { migrate } from "./migrate.ts";

const db = await connect();
try {
  const result = await migrate(db);
  console.log(`migrations applied; search: ${result.search}`);
} finally {
  close(db);
}
