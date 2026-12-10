// Where the CLI keeps what it knows, in the user's home, never in a working tree:
//
//   ~/.quillpath/config.json   the site, the org, the mailbox (host, user), no secrets (0600)
//   ~/.quillpath/state.json    what the connector has done: last UID per mailbox, counts, errors
//   ~/.quillpath/connect.log   the service's log, when it runs as a service
//
// Secrets (the sign-in token, the connector key, the mailbox password) go to the OS keychain
// (secrets.ts). QUILLPATH_HOME moves the directory (tests, a second profile).

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Mailbox {
  host: string;
  port: number;
  /** TLS from the first byte (993); false: STARTTLS (143). */
  secure: boolean;
  user: string;
  /** Folders to read; INBOX unless said. */
  folders: string[];
}

export interface Config {
  /** The quillpath site, e.g. https://quillpath.app or your own host */
  url?: string;
  /** The organization the connector writes to (id). */
  orgId?: string;
  orgName?: string;
  /** The organization key the connector uses (its id, to show and revoke; the secret is in the keychain). */
  keyId?: string;
  mailbox?: Mailbox;
  /** Minutes between two reads of the mailbox. */
  everyMinutes?: number;
}

export interface FolderState {
  uidValidity: string;
  lastUid: number;
}

export interface State {
  folders: Record<string, FolderState>;
  lastRunAt?: string;
  lastOkAt?: string;
  lastError?: string;
  sent: number;
  duplicates: number;
  failed: number;
}

export function home(): string {
  return process.env["QUILLPATH_HOME"] ?? join(homedir(), ".quillpath");
}

function ensureHome(): string {
  const dir = home();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function readJson<T>(name: string, fallback: T): T {
  const path = join(home(), name);
  if (!existsSync(path)) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(readFileSync(path, "utf8")) as T) };
  } catch {
    return fallback;
  }
}

function writeJson(name: string, value: unknown): void {
  const path = join(ensureHome(), name);
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}

export const loadConfig = (): Config => readJson<Config>("config.json", {});
export const saveConfig = (c: Config): void => writeJson("config.json", c);
export function patchConfig(patch: Partial<Config>): Config {
  const next = { ...loadConfig(), ...patch };
  saveConfig(next);
  return next;
}

export const emptyState = (): State => ({ folders: {}, sent: 0, duplicates: 0, failed: 0 });
export const loadState = (): State => readJson<State>("state.json", emptyState());
export const saveState = (s: State): void => writeJson("state.json", s);

export const logPath = (): string => join(ensureHome(), "connect.log");

/** The site without a trailing slash, from the config or QUILLPATH_URL. */
export function siteUrl(config: Config = loadConfig()): string {
  const url = process.env["QUILLPATH_URL"] ?? config.url;
  if (!url) throw new Error("No quillpath site yet: run `quillpath login --url https://…`");
  return url.replace(/\/+$/, "");
}
