// The commands. Each prints plainly and returns; main.ts wires them to the command line.
//
//   login     a person signs in in the browser (auth-service's CLI flow) and picks an org
//   connect   set up the shared mailbox once (an organization key for the connector, the
//             mailbox password, both in the keychain), then read it every few minutes
//   status    what the connector did last
//   doctor    can it reach quillpath, does the key work, does the mailbox open
//   logout    forget the sign-in (the connector keeps working with its own key)

import { hostname } from "node:os";
import { createInterface } from "node:readline/promises";
import {
  ApiError,
  createConnectorKey,
  ingest,
  orgs,
  pollLogin,
  revokeConnectorKey,
  session,
  startLogin,
  type Caller,
} from "./api.ts";
import {
  loadConfig,
  loadState,
  patchConfig,
  saveConfig,
  saveState,
  siteUrl,
  type Mailbox,
  type State,
} from "./config.ts";
import { client, readFolder } from "./mail.ts";
import { deleteSecret, getSecret, setSecret } from "./secrets.ts";

export const out = (line = ""): void => {
  process.stdout.write(line + "\n");
};
const fail = (message: string): never => {
  throw new Error(message);
};

async function ask(question: string, opts: { secret?: boolean; fallback?: string } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (opts.secret) {
    // Hide what is typed: write the prompt, then mute the echo.
    const write = (rl as unknown as { _writeToOutput?: (s: string) => void })._writeToOutput;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (s.includes(question)) process.stdout.write(s);
    };
    const answer = await rl.question(question);
    if (write) (rl as unknown as { _writeToOutput: typeof write })._writeToOutput = write;
    rl.close();
    process.stdout.write("\n");
    return answer.trim();
  }
  const suffix = opts.fallback ? ` [${opts.fallback}]` : "";
  const answer = (await rl.question(`${question}${suffix}: `)).trim();
  rl.close();
  return answer || opts.fallback || "";
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// ---- login ----

export async function login(opts: { url?: string; org?: string; open?: boolean }): Promise<void> {
  const url = (opts.url ?? loadConfig().url ?? (await ask("quillpath site (https://…)"))).replace(
    /\/+$/,
    "",
  );
  if (!/^https?:\/\//.test(url)) fail("The site must start with https:// (or http:// locally)");
  patchConfig({ url });
  const start = await startLogin(url);
  out("Approve this sign-in in your browser:");
  out(`  ${start.url}`);
  if (opts.open !== false) await openBrowser(start.url);
  out(`Waiting for approval (the link is valid for ${Math.round(start.expires_in / 60)} minutes)…`);
  const until = Date.now() + start.expires_in * 1000;
  let token: string | undefined;
  while (Date.now() < until) {
    const r = await pollLogin(url, start.state);
    if (r.status === "done" && r.token) {
      token = r.token;
      break;
    }
    if (r.status === "expired") break;
    await new Promise((res) => setTimeout(res, 2000));
  }
  if (!token) fail("Nobody approved the sign-in in time. Run `quillpath login` again.");
  await setSecret("session", token!);

  const list = await orgs({ url, token: token! });
  if (list.length === 0) fail(`You are in no organization yet: create one at ${url}/org/new`);
  const chosen =
    (opts.org && list.find((o) => o.id === opts.org || o.slug === opts.org)) ||
    (list.length === 1 ? list[0] : await pickOrg(list));
  if (!chosen) fail(`No organization ${opts.org}`);
  patchConfig({ orgId: chosen!.id, orgName: chosen!.name });
  const me = await session({ url, token: token!, orgId: chosen!.id });
  out(`✓ Signed in as ${me.user.name}, organization ${chosen!.name} (${me.principal.role}).`);
}

async function pickOrg(list: Awaited<ReturnType<typeof orgs>>) {
  list.forEach((o, i) => out(`  ${i + 1}. ${o.name} (${o.slug}, ${o.role})`));
  const n = Number(await ask("Which organization", { fallback: "1" }));
  return list[n - 1];
}

async function openBrowser(url: string) {
  const { spawn } = await import("node:child_process");
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    spawn(cmd, [url], {
      stdio: "ignore",
      detached: true,
      shell: process.platform === "win32",
    }).unref();
  } catch {
    /* the link is printed; the person opens it */
  }
}

export async function logout(): Promise<void> {
  await deleteSecret("session");
  out("Signed out. The connector, if set up, keeps working with its own organization key.");
}

// ---- connect: setup ----

async function personCaller(): Promise<Caller> {
  const config = loadConfig();
  const token = await getSecret("session");
  if (!token || !config.orgId) fail("Sign in first: `quillpath login`");
  return { url: siteUrl(config), token: token!, orgId: config.orgId! };
}

export async function connectorCaller(): Promise<Caller> {
  const config = loadConfig();
  const token = await getSecret("key");
  if (!token || !config.orgId) fail("The connector is not set up: `quillpath connect --setup`");
  return { url: siteUrl(config), token: token!, orgId: config.orgId! };
}

export async function setup(opts: {
  host?: string;
  port?: string;
  user?: string;
  folders?: string;
  starttls?: boolean;
  key?: string;
  /** Read the mailbox password from stdin (servers, scripts), not a prompt. */
  passwordStdin?: boolean;
}): Promise<void> {
  const config = loadConfig();
  // The organization key the connector runs with. Made here by a signed-in admin, or pasted.
  if (opts.key) {
    await setSecret("key", opts.key);
    out("✓ Using the organization key you gave.");
  } else if (!(await getSecret("key"))) {
    const person = await personCaller();
    const org = config.orgId!;
    try {
      const k = await createConnectorKey(person, org, `quillpath connect (${hostname()})`);
      const where = await setSecret("key", k.secret);
      patchConfig({ keyId: k.id });
      out(
        `✓ Made an organization key for this connector (${where === "keychain" ? "in the keychain" : "in ~/.quillpath, 0600"}).`,
      );
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404))
        fail(
          `Making an organization key needs an admin of ${config.orgName ?? org}. Ask one to make a ` +
            `key with write access at ${siteUrl(config)}/account/keys and run \`quillpath connect --setup --key <key>\`.`,
        );
      throw e;
    }
  }

  const host =
    opts.host ?? (await ask("IMAP server", { fallback: config.mailbox?.host ?? "imap.gmail.com" }));
  const secure = !opts.starttls;
  const port = Number(
    opts.port ??
      (await ask("IMAP port", { fallback: String(config.mailbox?.port ?? (secure ? 993 : 143)) })),
  );
  const user =
    opts.user ??
    (await ask("Mailbox user (the shared address)", { fallback: config.mailbox?.user ?? "" }));
  const folders = (opts.folders ?? config.mailbox?.folders.join(",") ?? "INBOX")
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
  const mailbox: Mailbox = { host, port, secure, user, folders };
  const password = opts.passwordStdin
    ? (await readStdin()).trim()
    : await ask("Mailbox password (an app password for Gmail): ", { secret: true });
  if (!password) fail("A password is needed to read the mailbox");

  // Check before keeping anything.
  const imap = client(mailbox, password);
  try {
    await imap.connect();
    for (const f of folders) {
      const lock = await imap.getMailboxLock(f, { readOnly: true });
      lock.release();
    }
  } catch (e) {
    fail(`The mailbox did not open: ${(e as Error).message}`);
  } finally {
    await imap.logout().catch(() => undefined);
  }
  await setSecret("mailbox", password);
  patchConfig({ mailbox, everyMinutes: config.everyMinutes ?? 5 });
  out(`✓ ${user} on ${host} opens; folders ${folders.join(", ")}.`);
  out("Run `quillpath connect` to start, or `quillpath service install` to keep it running.");
}

// ---- connect: one pass, and the loop ----

export interface PassOptions {
  dryRun?: boolean;
  limit?: number;
  backfillDays?: number;
  log?: (line: string) => void;
}

/** Reads every folder once and hands new messages to quillpath. Returns the counts. */
export async function pass(opts: PassOptions = {}): Promise<State> {
  const log = opts.log ?? out;
  const config = loadConfig();
  const mailbox = config.mailbox ?? fail("No mailbox yet: `quillpath connect --setup`");
  const password =
    (await getSecret("mailbox")) ?? fail("No mailbox password: `quillpath connect --setup`");
  const api = opts.dryRun ? undefined : await connectorCaller();
  const state = loadState();
  state.lastRunAt = new Date().toISOString();
  const imap = client(mailbox!, password!);
  try {
    await imap.connect();
    for (const folder of mailbox!.folders) {
      const read = await readFolder(imap, folder, state.folders[folder], {
        limit: opts.limit ?? 200,
        backfillDays: opts.backfillDays ?? 90,
      });
      let last =
        state.folders[folder]?.uidValidity === read.uidValidity
          ? state.folders[folder]!.lastUid
          : 0;
      for (const { uid, message } of read.messages) {
        if (!message) {
          last = uid; // nothing quillpath can use (no sender, no Message-ID)
          continue;
        }
        const who = `${message.from.email} → ${[...message.to, ...message.cc].map((a) => a.email).join(", ")}`;
        if (opts.dryRun) {
          log(`would send  ${message.date.slice(0, 16)}  ${who}  “${message.subject}”`);
          continue;
        }
        try {
          const r = await ingest(api!, message);
          if (r.duplicate) state.duplicates++;
          else state.sent++;
          log(
            `${r.duplicate ? "seen      " : "sent      "}${message.date.slice(0, 16)}  “${message.subject}”  ${r.matched}${r.dealId ? ` ${r.dealId}` : ""}`,
          );
          last = uid;
        } catch (e) {
          // Stop this folder at the first failure: the next pass starts from here again.
          state.failed++;
          state.lastError =
            e instanceof ApiError ? `${e.status} ${e.code}: ${e.message}` : (e as Error).message;
          log(`failed    “${message.subject}”: ${state.lastError}`);
          break;
        }
      }
      if (!opts.dryRun) state.folders[folder] = { uidValidity: read.uidValidity, lastUid: last };
    }
    if (!opts.dryRun) {
      state.lastOkAt = new Date().toISOString();
      if (state.failed === 0) delete state.lastError;
    }
  } finally {
    await imap.logout().catch(() => undefined);
    if (!opts.dryRun) saveState(state);
  }
  return state;
}

export async function run(opts: { once?: boolean; dryRun?: boolean }): Promise<void> {
  const every = (loadConfig().everyMinutes ?? 5) * 60_000;
  const stamp = () => new Date().toISOString().slice(0, 19).replace("T", " ");
  const log = (line: string) => out(`${stamp()}  ${line}`);
  for (;;) {
    try {
      const s = await pass({
        dryRun: opts.dryRun ?? false,
        log,
        ...(opts.dryRun ? { limit: 20 } : {}),
      });
      if (!opts.dryRun)
        log(`pass done: ${s.sent} sent, ${s.duplicates} already seen, ${s.failed} failed in all`);
    } catch (e) {
      const state = loadState();
      state.lastError = (e as Error).message;
      saveState(state);
      log(`pass failed: ${(e as Error).message}`);
    }
    if (opts.once || opts.dryRun) return;
    await new Promise((res) => setTimeout(res, every));
  }
}

// ---- status, doctor, disconnect ----

export async function status(): Promise<void> {
  const config = loadConfig();
  const state = loadState();
  out(`site          ${config.url ?? "—"}`);
  out(`organization  ${config.orgName ?? "—"}${config.orgId ? ` (${config.orgId})` : ""}`);
  out(`signed in     ${(await getSecret("session")) ? "yes" : "no"}`);
  out(
    `connector key ${(await getSecret("key")) ? "set" : "not set"}${config.keyId ? ` (${config.keyId})` : ""}`,
  );
  out(
    `mailbox       ${config.mailbox ? `${config.mailbox.user} on ${config.mailbox.host}, ${config.mailbox.folders.join(", ")}` : "not set"}`,
  );
  out(
    `last pass     ${state.lastRunAt ?? "never"}${state.lastOkAt ? `, last success ${state.lastOkAt}` : ""}`,
  );
  out(`messages      ${state.sent} sent, ${state.duplicates} already seen, ${state.failed} failed`);
  if (state.lastError) out(`last error    ${state.lastError}`);
}

export async function doctor(): Promise<boolean> {
  let ok = true;
  const check = async (label: string, f: () => Promise<string>) => {
    try {
      out(`✓ ${label}: ${await f()}`);
    } catch (e) {
      ok = false;
      out(`✗ ${label}: ${(e as Error).message}`);
    }
  };
  const config = loadConfig();
  await check("site", async () => {
    const res = await fetch(`${siteUrl(config)}/v1/auth/.well-known/jwks.json`);
    if (!res.ok) throw new Error(`${res.status} from ${siteUrl(config)}`);
    return siteUrl(config);
  });
  await check("connector key", async () => {
    const me = await session(await connectorCaller());
    if (!me.principal.permissions.includes("records.write"))
      throw new Error("the key cannot write here");
    return `${me.workspace.name}, ${me.principal.via}, role ${me.principal.role}`;
  });
  await check("mailbox", async () => {
    const mailbox = config.mailbox ?? fail("not set");
    const password = (await getSecret("mailbox")) ?? fail("no password");
    const imap = client(mailbox!, password!);
    try {
      await imap.connect();
      const counts: string[] = [];
      for (const f of mailbox!.folders) {
        const s = await imap.status(f, { messages: true });
        counts.push(`${f} ${(s && s.messages) ?? "?"} messages`);
      }
      return `${mailbox!.user} on ${mailbox!.host}: ${counts.join(", ")}`;
    } finally {
      await imap.logout().catch(() => undefined);
    }
  });
  return ok;
}

export async function disconnect(opts: { keepKey?: boolean }): Promise<void> {
  const config = loadConfig();
  if (!opts.keepKey && config.keyId && config.orgId) {
    const token = await getSecret("session");
    if (token) {
      await revokeConnectorKey(
        { url: siteUrl(config), token, orgId: config.orgId },
        config.orgId,
        config.keyId,
      ).then(
        () => out("✓ Revoked the connector's organization key."),
        (e: Error) =>
          out(
            `The key could not be revoked (${e.message}); revoke it at ${siteUrl(config)}/account/keys.`,
          ),
      );
    } else out(`Sign in to revoke the key, or revoke it at ${siteUrl(config)}/account/keys.`);
  }
  await deleteSecret("key");
  await deleteSecret("mailbox");
  const { mailbox: _m, keyId: _k, ...rest } = config;
  void _m;
  void _k;
  saveConfig(rest);
  saveState({ folders: {}, sent: 0, duplicates: 0, failed: 0 });
  out("✓ The mailbox is disconnected from this machine.");
}
