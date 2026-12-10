// Reading the organization's shared mailbox over IMAP (decision 83). The connector only reads
// and hands each message to quillpath; it never deletes, moves or marks mail. What it has seen
// is the last UID per folder (state.json), checked against the folder's UIDVALIDITY.

import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import type { MailMessage } from "./api.ts";
import type { FolderState, Mailbox } from "./config.ts";

type Address = { email: string; name?: string };

function addresses(a: AddressObject | AddressObject[] | undefined): Address[] {
  const list = (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value);
  const out: Address[] = [];
  for (const v of list) {
    // A group ("Team: a@x, b@x;") nests its members.
    const members = v.group ?? [v];
    for (const m of members)
      if (m.address)
        out.push(
          m.name
            ? { email: m.address.toLowerCase(), name: m.name }
            : { email: m.address.toLowerCase() },
        );
  }
  return out;
}

const bare = (id: string) => id.trim().replace(/^<|>$/g, "");

/** A parsed message as quillpath's `POST /v1/mail/messages` takes it; null when unusable. */
export function messageOf(mail: ParsedMail): MailMessage | null {
  const from = addresses(mail.from)[0];
  if (!from || !mail.messageId) return null;
  const refs = Array.isArray(mail.references)
    ? mail.references
    : mail.references
      ? [mail.references]
      : [];
  const m: MailMessage = {
    messageId: bare(mail.messageId),
    from,
    to: addresses(mail.to),
    cc: addresses(mail.cc),
    subject: mail.subject ?? "",
    date: (mail.date ?? new Date()).toISOString(),
  };
  if (mail.inReplyTo) m.inReplyTo = bare(mail.inReplyTo);
  if (refs.length) m.references = refs.map(bare).slice(-50);
  // The text is for a short summary on quillpath's side; enough of it, not the whole thread.
  const text = (mail.text ?? "").trim();
  if (text) m.text = text.slice(0, 20_000);
  return m;
}

export async function parse(source: Buffer | string): Promise<MailMessage | null> {
  return messageOf(await simpleParser(source, { skipHtmlToText: false, skipImageLinks: true }));
}

export interface FolderRead {
  folder: string;
  uidValidity: string;
  messages: { uid: number; message: MailMessage | null }[];
}

export function client(mailbox: Mailbox, password: string): ImapFlow {
  return new ImapFlow({
    host: mailbox.host,
    port: mailbox.port,
    secure: mailbox.secure,
    auth: { user: mailbox.user, pass: password },
    logger: false,
  });
}

/**
 * New messages in one folder since `seen`, oldest first, at most `limit`. A first read (or a
 * folder whose UIDVALIDITY changed) starts `backfillDays` back.
 */
export async function readFolder(
  imap: ImapFlow,
  folder: string,
  seen: FolderState | undefined,
  opts: { limit: number; backfillDays: number },
): Promise<FolderRead> {
  const lock = await imap.getMailboxLock(folder, { readOnly: true });
  try {
    const box = imap.mailbox;
    const uidValidity = box ? String(box.uidValidity) : "";
    const fresh = !seen || seen.uidValidity !== uidValidity;
    let uids: number[];
    if (fresh) {
      const since = new Date(Date.now() - opts.backfillDays * 86_400_000);
      uids = ((await imap.search({ since }, { uid: true })) || []) as number[];
    } else {
      uids = ((await imap.search({ uid: `${seen.lastUid + 1}:*` }, { uid: true })) ||
        []) as number[];
      uids = uids.filter((u) => u > seen.lastUid);
    }
    uids.sort((a, b) => a - b);
    const take = uids.slice(0, opts.limit);
    const messages: FolderRead["messages"] = [];
    for (const uid of take) {
      const msg = await imap.fetchOne(String(uid), { source: true }, { uid: true });
      messages.push({ uid, message: msg && msg.source ? await parse(msg.source) : null });
    }
    return { folder, uidValidity, messages };
  } finally {
    lock.release();
  }
}
