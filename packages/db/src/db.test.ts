import { createServices, listDirectory, type ServiceContext } from "@quillpath/core";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { close, connect, internalsOf } from "./connect.ts";
import { migrate } from "./migrate.ts";
import { forOrg } from "./org.ts";
import { openTempDatabase, type TempDatabase } from "./testing.ts";

const ORG = "org_conc";
const ctx: ServiceContext = { orgId: ORG, actor: { id: "usr_a", type: "user" } };
const team = listDirectory(async () => [{ id: "usr_a", name: "A", role: "admin" as const }]);

const open: TempDatabase[] = [];
afterEach(() => {
  for (const t of open.splice(0)) t.cleanup();
});
async function temp(search = true) {
  const t = await openTempDatabase({ search });
  open.push(t);
  return t;
}

describe("connect and migrate", () => {
  it("creates the directory of a file: url and migrates idempotently", async () => {
    const dir = mkdtempSync(join(tmpdir(), "quillpath-connect-"));
    try {
      const url = `file:${join(dir, "nested", "deeper", "q.db")}`;
      const db = await connect({ url, flect: false });
      expect((await migrate(db)).search).toBe("fts5");
      expect((await migrate(db)).search).toBe("fts5");
      expect(existsSync(join(dir, "nested", "deeper", "q.db"))).toBe(true);
      close(db);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes no client: a handle is an empty frozen object", async () => {
    const t = await temp();
    expect(Object.keys(t.db)).toEqual([]);
    expect(Object.isFrozen(t.db)).toBe(true);
    expect(() => internalsOf({} as typeof t.db)).toThrow();
    expect(() => forOrg(t.db, "")).toThrow();
  });
});

describe("event log", () => {
  it("is append-only: no delete, no update except setting undone_by once", async () => {
    const t = await temp();
    const svc = createServices({ open: (o) => forOrg(t.db, o), directory: team });
    const { commandId } = await svc.createDeal(ctx, { title: "x" });
    const client = await internalsOf(t.db).client();
    await expect(client.execute("DELETE FROM events")).rejects.toThrow(/append-only/);
    await expect(client.execute("UPDATE events SET action = 'tampered'")).rejects.toThrow(
      /append-only/,
    );
    await svc.undo(ctx, { commandId });
    await expect(
      client.execute({
        sql: "UPDATE events SET undone_by = 'cmd_again' WHERE command_id = ?",
        args: [commandId],
      }),
    ).rejects.toThrow(/append-only/);
  });
});

describe("concurrent writers", () => {
  it("serialises many in-process commands over two handles on one file; seq stays gapless", async () => {
    const t = await temp();
    const second = await connect({ url: t.url, flect: false });
    try {
      const svcs = [t.db, second].map((db) =>
        createServices({ open: (o) => forOrg(db, o), directory: team }),
      );
      const results = await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          svcs[i % 2]!.createDeal(ctx, { title: `deal ${i}`, companyName: `c${i}` }),
        ),
      );
      expect(new Set(results.map((r) => r.dealId)).size).toBe(40);
      const events = await forOrg(t.db, ORG).eventsSince(0, 10_000);
      expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
      expect((await svcs[0]!.listDeals(ctx, { scope: "team", limit: 100 })).total).toBe(40);
    } finally {
      close(second);
    }
  });

  it("shares the file with another process writing at the same time", async () => {
    const t = await temp();
    const svc = createServices({ open: (o) => forOrg(t.db, o), directory: team });
    const script = fileURLToPath(new URL("../test-fixtures/concurrent-writer.js", import.meta.url));
    const proc = spawn(process.execPath, [script, t.url, ORG, "30"], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += String(d)));
    const exited = new Promise<number>((resolve) => proc.on("exit", (code) => resolve(code ?? -1)));
    for (let i = 0; i < 30; i++) {
      await svc.createDeal(ctx, { title: `parent ${i}` });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(await exited, stderr).toBe(0);
    const events = await forOrg(t.db, ORG).eventsSince(0, 10_000);
    expect(events.filter((e) => e.action === "test.child_write")).toHaveLength(30);
    expect(events.filter((e) => e.action === "deal.created")).toHaveLength(30);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    // The two processes really interleaved.
    const child = events.filter((e) => e.action === "test.child_write").map((e) => e.seq);
    const parent = events.filter((e) => e.action === "deal.created").map((e) => e.seq);
    expect(Math.min(...child)).toBeLessThan(Math.max(...parent));
    expect(Math.min(...parent)).toBeLessThan(Math.max(...child));
  }, 30_000);
});

describe("jobs", () => {
  it("claims each due job once, re-claims an expired lease, and records failures", async () => {
    const t = await temp();
    const jobs = forOrg(t.db, ORG).jobs;
    const now = new Date("2026-11-10T12:00:00Z");
    const id = await jobs.enqueue({ type: "sync", runAt: now.toISOString() });
    await jobs.enqueue({ type: "later", runAt: "2026-11-11T12:00:00Z" });
    const [x, y] = await Promise.all([jobs.claim("w1", 1000, now), jobs.claim("w2", 1000, now)]);
    expect([x?.id, y?.id].filter(Boolean)).toEqual([id]);
    const again = await jobs.claim("w3", 1000, new Date(now.getTime() + 2000));
    expect(again).toMatchObject({ id, attempts: 2, lockedBy: "w3" });
    await jobs.fail(id, "boom");
    expect((await jobs.list("failed")).map((j) => j.lastError)).toEqual(["boom"]);
  });
});
