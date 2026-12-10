// Opening the database. This module and its siblings are the only code that
// touches the client (invariant 1); what leaves the package is an opaque
// `Database` handle that can do nothing but be passed to `forOrg`, `migrate`
// and `close`.
//
// On Flect, `createEnv().db('DB')` hands out a libsql client on a lease and
// re-resolves it when the lease ends, so the client is asked for on every
// operation instead of being held. Locally, a plain `file:` database.

import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as schema from "./schema.ts";

export const DEFAULT_DATABASE_URL = "file:./.data/quillpath.db";

/** How long a local writer waits for another process's lock before SQLITE_BUSY. */
const BUSY_TIMEOUT_MS = 5000;

declare const brand: unique symbol;

/** An open database. Opaque: the only way to query it is `forOrg(db, orgId)`. */
export interface Database {
  readonly [brand]: "quillpath.Database";
}

export type Orm = LibSQLDatabase<typeof schema>;

export interface Internals {
  readonly kind: "file" | "flect" | "remote";
  readonly url: string;
  client(): Promise<Client>;
  orm(): Promise<Orm>;
  /**
   * Runs `fn` while no other write transaction of this process runs on the same
   * database. The local libsql driver waits for a lock synchronously, blocking
   * the event loop, so two in-process writers on one file would deadlock;
   * SQLite allows one writer anyway.
   */
  serialiseWrites<T>(fn: () => Promise<T>): Promise<T>;
  /** Whether the FTS5 search index exists; checked once. */
  searchIndex(): Promise<boolean>;
  close(): void;
}

const handles = new WeakMap<Database, Internals>();
const writeQueues = new Map<string, Promise<unknown>>();

/** For this package's modules only; not exported from the package. */
export function internalsOf(db: Database): Internals {
  const internals = handles.get(db);
  if (!internals) throw new Error("Not a quillpath database handle");
  return internals;
}

function queueFor(key: string) {
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const previous = writeQueues.get(key) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    writeQueues.set(
      key,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  };
}

function makeHandle(
  base: Omit<Internals, "searchIndex" | "serialiseWrites">,
  queueKey: string,
): Database {
  let search: Promise<boolean> | undefined;
  const internals: Internals = {
    ...base,
    serialiseWrites: queueFor(queueKey),
    searchIndex() {
      search ??= base
        .client()
        .then((c) =>
          c.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'search_fts'"),
        )
        .then((r) => r.rows.length > 0);
      return search;
    },
  };
  const db = Object.freeze({}) as Database;
  handles.set(db, internals);
  return db;
}

export interface ConnectOptions {
  /** `file:` path or libsql URL. Default: `DATABASE_URL`, else `file:./.data/quillpath.db`. */
  url?: string;
  /** Force (or refuse) the Flect binding. Default: when `FLECT_BROKER_URL` is set. */
  flect?: boolean;
  /** Flect binding name. Default `DB`. */
  binding?: string;
}

export async function connect(options: ConnectOptions = {}): Promise<Database> {
  const useFlect = options.flect ?? Boolean(process.env["FLECT_BROKER_URL"]);
  if (useFlect) {
    const { createEnv } = await import("@dotlabshq/flect-sdk");
    const env = createEnv();
    const binding = options.binding ?? "DB";
    let cached: { client: Client; orm: Orm } | undefined;
    const client = () => env.db<Client>(binding);
    return makeHandle(
      {
        kind: "flect",
        url: `flect:${binding}`,
        client,
        async orm() {
          const c = await client();
          if (cached?.client !== c) cached = { client: c, orm: drizzle(c, { schema }) };
          return cached.orm;
        },
        close() {},
      },
      `flect:${binding}`,
    );
  }

  const url = options.url ?? process.env["DATABASE_URL"] ?? DEFAULT_DATABASE_URL;
  const isFile = url.startsWith("file:");
  const memory = url.includes(":memory:");
  let key = url;
  if (isFile && !memory) {
    const path = resolve(url.slice("file:".length).split("?")[0] ?? "");
    mkdirSync(dirname(path), { recursive: true });
    key = `file:${path}`;
  }
  const client = createClient({ url: isFile && !memory ? key : url, timeout: BUSY_TIMEOUT_MS });
  if (isFile && !memory) await client.execute("PRAGMA journal_mode = WAL");
  const orm = drizzle(client, { schema });
  return makeHandle(
    {
      kind: isFile ? "file" : "remote",
      url: isFile && !memory ? key : url,
      client: async () => client,
      orm: async () => orm,
      close: () => client.close(),
    },
    key,
  );
}

export function close(db: Database): void {
  internalsOf(db).close();
}
