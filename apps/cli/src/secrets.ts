// Secrets in the OS keychain (macOS Keychain, Windows Credential Manager, the Secret Service on
// Linux) through @napi-rs/keyring. Where there is none (a headless server), a file in
// ~/.quillpath with mode 0600, and the CLI says so. Never printed, never logged.

import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type * as Keyring from "@napi-rs/keyring";
import { home } from "./config.ts";

const SERVICE = "quillpath";
export type SecretName = "session" | "key" | "mailbox";

let keyring: typeof Keyring | null | undefined;
async function ring() {
  if (keyring !== undefined) return keyring;
  if (process.env["QUILLPATH_NO_KEYCHAIN"] === "1") return (keyring = null);
  try {
    keyring = await import("@napi-rs/keyring");
  } catch {
    keyring = null;
  }
  return keyring;
}

const filePath = (name: SecretName) => join(home(), `secret-${name}`);

export async function setSecret(name: SecretName, value: string): Promise<"keychain" | "file"> {
  const k = await ring();
  if (k) {
    try {
      new k.Entry(SERVICE, name).setPassword(value);
      if (existsSync(filePath(name))) unlinkSync(filePath(name));
      return "keychain";
    } catch {
      /* no keychain service running: fall through to the file */
    }
  }
  writeFileSync(filePath(name), value, { mode: 0o600 });
  return "file";
}

export async function getSecret(name: SecretName): Promise<string | undefined> {
  const k = await ring();
  if (k) {
    try {
      const v = new k.Entry(SERVICE, name).getPassword();
      if (v) return v;
    } catch {
      /* not there, or no keychain: try the file */
    }
  }
  return existsSync(filePath(name)) ? readFileSync(filePath(name), "utf8").trim() : undefined;
}

export async function deleteSecret(name: SecretName): Promise<void> {
  const k = await ring();
  if (k) {
    try {
      new k.Entry(SERVICE, name).deletePassword();
    } catch {
      /* nothing to delete */
    }
  }
  if (existsSync(filePath(name))) unlinkSync(filePath(name));
}
