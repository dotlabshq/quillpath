#!/usr/bin/env node
// quillpath from the terminal (decision 84). Sign in, connect the organization's shared mailbox,
// keep it running as a service. The connector is thin: it reads mail and hands it to
// quillpath's API, which decides what each message means (decision 83).

import { Command } from "commander";
import { disconnect, doctor, login, logout, out, run, setup, status } from "./commands.ts";
import { control, install, serviceState, tail, uninstall } from "./service.ts";

const VERSION = "0.1.0";

const program = new Command()
  .name("quillpath")
  .description(
    "quillpath from the terminal: sign in and connect your organization's shared mailbox",
  )
  .version(VERSION);

program
  .command("login")
  .description("sign in in your browser and pick the organization")
  .option("--url <site>", "the quillpath site, e.g. https://quillpath.example.com")
  .option("--org <id-or-slug>", "the organization, when you are in several")
  .option("--no-open", "print the link instead of opening the browser")
  .action((o: { url?: string; org?: string; open?: boolean }) => login(o));

program
  .command("logout")
  .description("forget the sign-in on this machine")
  .action(() => logout());

program
  .command("connect")
  .description("read the organization's shared mailbox and send new mail to quillpath")
  .option("--setup", "set up (or change) the mailbox and the connector's key")
  .option("--host <host>", "IMAP server (with --setup)")
  .option("--port <port>", "IMAP port (with --setup)")
  .option("--user <user>", "mailbox user, the shared address (with --setup)")
  .option("--folders <list>", "folders to read, comma-separated; default INBOX (with --setup)")
  .option("--starttls", "STARTTLS on 143 instead of TLS on 993 (with --setup)")
  .option("--password-stdin", "read the mailbox password from stdin (with --setup)")
  .option(
    "--key <bwt>",
    "an organization key made at /account/keys, instead of making one (with --setup)",
  )
  .option("--once", "read once and stop")
  .option("--dry-run", "show what would be sent (the 20 oldest new messages); send nothing")
  .action(async (o: Record<string, string | boolean | undefined>) => {
    if (o["setup"]) {
      await setup({
        ...(typeof o["host"] === "string" ? { host: o["host"] } : {}),
        ...(typeof o["port"] === "string" ? { port: o["port"] } : {}),
        ...(typeof o["user"] === "string" ? { user: o["user"] } : {}),
        ...(typeof o["folders"] === "string" ? { folders: o["folders"] } : {}),
        ...(typeof o["key"] === "string" ? { key: o["key"] } : {}),
        ...(o["starttls"] ? { starttls: true } : {}),
        ...(o["passwordStdin"] ? { passwordStdin: true } : {}),
      });
      return;
    }
    await run({ once: Boolean(o["once"]), dryRun: Boolean(o["dryRun"]) });
  });

program
  .command("disconnect")
  .description("stop using the mailbox on this machine and revoke the connector's key")
  .option("--keep-key", "do not revoke the organization key")
  .action((o: { keepKey?: boolean }) => disconnect(o));

program
  .command("status")
  .description("what the connector did last")
  .action(async () => {
    await status();
    out(`service       ${serviceState()}`);
  });

program
  .command("doctor")
  .description("check the site, the connector's key and the mailbox")
  .action(async () => {
    if (!(await doctor())) process.exitCode = 1;
  });

const service = program.command("service").description("run the connector in the background");
service
  .command("install")
  .description("install and start it (macOS launchd, Linux systemd --user)")
  .action(() => out(install()));
service
  .command("uninstall")
  .description("stop and remove it")
  .action(() => out(uninstall()));
service
  .command("start")
  .description("start it")
  .action(() => out(control("start")));
service
  .command("stop")
  .description("stop it")
  .action(() => out(control("stop")));
service
  .command("status")
  .description("is it running")
  .action(() => out(serviceState()));
service
  .command("logs")
  .description("the last lines of its log")
  .option("-n <lines>", "how many lines", "40")
  .action((o: { n: string }) => out(tail(Number(o.n))));

program.parseAsync().catch((e: Error) => {
  process.stderr.write(`quillpath: ${e.message}\n`);
  process.exitCode = 1;
});
