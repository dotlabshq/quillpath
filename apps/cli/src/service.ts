// `quillpath service`: run `quillpath connect` in the background, started with the user's
// session and restarted if it stops. A per-user service, never root: macOS launchd
// (~/Library/LaunchAgents), Linux systemd --user. Windows: not yet (run it in a terminal or a
// scheduled task).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { home, logPath } from "./config.ts";

const LABEL = "dev.quillpath.connect";

function program(): string[] {
  // The same node and script that run this command, so the service runs this install.
  return [process.execPath, process.argv[1] ?? "quillpath"];
}

const plistPath = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const unitPath = () => join(homedir(), ".config", "systemd", "user", "quillpath-connect.service");

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plist(args: string[], log: string, env: Record<string, string>): string {
  const envXml = Object.entries(env)
    .map(([k, v]) => `      <key>${xml(k)}</key><string>${xml(v)}</string>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key><string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
${args.map((a) => `      <string>${xml(a)}</string>`).join("\n")}
    </array>
    <key>EnvironmentVariables</key>
    <dict>
${envXml}
    </dict>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><true/>
    <key>ThrottleInterval</key><integer>60</integer>
    <key>StandardOutPath</key><string>${xml(log)}</string>
    <key>StandardErrorPath</key><string>${xml(log)}</string>
  </dict>
</plist>
`;
}

export function unit(args: string[], env: Record<string, string>): string {
  const quoted = args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
  const envLines = Object.entries(env)
    .map(([k, v]) => `Environment=${k}=${v}`)
    .join("\n");
  return `[Unit]
Description=quillpath connect: the organization's shared mailbox to quillpath
After=network-online.target

[Service]
ExecStart=${quoted}
${envLines}
Restart=always
RestartSec=60

[Install]
WantedBy=default.target
`;
}

function env(): Record<string, string> {
  const e: Record<string, string> = { QUILLPATH_HOME: home() };
  if (process.env["QUILLPATH_NO_KEYCHAIN"])
    e["QUILLPATH_NO_KEYCHAIN"] = process.env["QUILLPATH_NO_KEYCHAIN"];
  return e;
}

const sh = (cmd: string, args: string[]) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    return (e as { stdout?: string }).stdout ?? "";
  }
};

export function install(): string {
  const args = [...program(), "connect"];
  if (process.platform === "darwin") {
    const path = plistPath();
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path)) sh("launchctl", ["unload", path]);
    writeFileSync(path, plist(args, logPath(), env()));
    sh("launchctl", ["load", "-w", path]);
    return `Installed and started (launchd, ${path}). Log: ${logPath()}`;
  }
  if (process.platform === "linux") {
    const path = unitPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, unit(args, env()));
    sh("systemctl", ["--user", "daemon-reload"]);
    sh("systemctl", ["--user", "enable", "--now", "quillpath-connect.service"]);
    return `Installed and started (systemd --user, ${path}). Log: journalctl --user -u quillpath-connect`;
  }
  throw new Error(
    "Running as a service is macOS and Linux for now; on Windows run `quillpath connect` in a terminal or a scheduled task.",
  );
}

export function uninstall(): string {
  if (process.platform === "darwin") {
    const path = plistPath();
    if (existsSync(path)) {
      sh("launchctl", ["unload", path]);
      unlinkSync(path);
    }
    return "Stopped and removed.";
  }
  if (process.platform === "linux") {
    sh("systemctl", ["--user", "disable", "--now", "quillpath-connect.service"]);
    if (existsSync(unitPath())) unlinkSync(unitPath());
    sh("systemctl", ["--user", "daemon-reload"]);
    return "Stopped and removed.";
  }
  return "Nothing installed on this system.";
}

export function control(action: "start" | "stop"): string {
  if (process.platform === "darwin") {
    if (!existsSync(plistPath())) return "Not installed: `quillpath service install`.";
    sh("launchctl", [action === "start" ? "load" : "unload", plistPath()]);
    return action === "start" ? "Started." : "Stopped.";
  }
  if (process.platform === "linux") {
    sh("systemctl", ["--user", action, "quillpath-connect.service"]);
    return action === "start" ? "Started." : "Stopped.";
  }
  return "Not supported on this system.";
}

export function serviceState(): string {
  if (process.platform === "darwin") {
    if (!existsSync(plistPath())) return "not installed";
    const line = sh("launchctl", ["list"])
      .split("\n")
      .find((l) => l.includes(LABEL));
    if (!line) return "installed, not running";
    const pid = line.split(/\s+/)[0];
    return pid && pid !== "-" ? `running (pid ${pid})` : "installed, not running";
  }
  if (process.platform === "linux") {
    if (!existsSync(unitPath())) return "not installed";
    return (
      sh("systemctl", ["--user", "is-active", "quillpath-connect.service"]).trim() || "unknown"
    );
  }
  return "not supported here";
}

export function tail(lines = 40): string {
  if (!existsSync(logPath())) return "(no log yet)";
  return readFileSync(logPath(), "utf8")
    .split("\n")
    .slice(-lines - 1)
    .join("\n");
}
