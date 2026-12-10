# quillpath CLI

`quillpath` from the terminal (decision 84): sign in, connect the organization's
shared mailbox, keep it running as a service. The connector is thin: it reads
mail over IMAP and hands each message to quillpath's API
(`POST /v1/mail/messages`), which decides what it means (decision 83). It never
deletes, moves or marks mail.

```
npm i -g quillpath
quillpath login --url https://<your quillpath site>   # approve in the browser, pick the org
quillpath connect --setup                             # makes an organization key, asks for the mailbox
quillpath connect --dry-run                           # what would be sent, nothing sent
quillpath connect                                     # read every 5 minutes
quillpath service install                             # or keep it running in the background
quillpath status | doctor | service logs
quillpath disconnect                                  # stop, revoke the connector's key
```

- **The mailbox:** one shared address per organization (e.g. `crm@company.com`).
  People CC or BCC it on what quillpath should see. With Gmail, use an app
  password (`imap.gmail.com`, 993).
- **Credentials stay on this machine:** the sign-in token, the connector's
  organization key and the mailbox password go to the OS keychain (a 0600 file
  in `~/.quillpath` where there is none). quillpath never sees the mailbox
  password.
- **The connector's key:** `connect --setup` makes an organization key
  (`quillpath connect (<host>)`, write, member) when the signed-in person may
  (an admin); otherwise an admin makes one at `/account/keys` and you pass it
  with `--key`. Scripts and servers: `--password-stdin`, and
  `QUILLPATH_HOME`, `QUILLPATH_URL`, `QUILLPATH_NO_KEYCHAIN=1`.
- **What is read:** INBOX unless `--folders`; the first run goes 90 days back;
  then new messages by UID. A message quillpath already has (same Message-ID)
  changes nothing, so a re-read is harmless.
- **Service:** macOS launchd (`~/Library/LaunchAgents/dev.quillpath.connect.plist`),
  Linux systemd `--user`. Windows: run `quillpath connect` in a terminal or a
  scheduled task for now.

Not yet: sending approved mail over SMTP, `.ics` invitations, terminal views of
the desk and deals (see the plan in `docs/DECISIONS.md`, decision 84).

Build: `pnpm --filter quillpath build` → `dist/quillpath.js`. Tests: `pnpm test`.
