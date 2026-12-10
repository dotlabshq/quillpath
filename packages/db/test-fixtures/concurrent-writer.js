// A second process writing events to the same SQLite file, the way the worker
// will next to the api. Used by db.test.ts; plain JavaScript so it runs without
// a TypeScript loader. It assigns `seq` as packages/db does: max + 1 inside a
// write transaction.
import { createClient } from "@libsql/client";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const [url, orgId, count] = process.argv.slice(2);
const client = createClient({ url, timeout: 10_000 });
for (let i = 0; i < Number(count); i++) {
  const tx = await client.transaction("write");
  const { rows } = await tx.execute({
    sql: "SELECT coalesce(max(seq), 0) AS m FROM events WHERE org_id = ?",
    args: [orgId],
  });
  await tx.execute({
    sql: `INSERT INTO events (org_id, seq, id, command_id, actor, actor_type, entity_type, entity_id, action, created_at)
          VALUES (?, ?, ?, ?, 'worker', 'system', 'deal', 'deal_none', 'test.child_write', ?)`,
    args: [orgId, Number(rows[0].m) + 1, `evt_child${i}`, `cmd_child${i}`, Date.now()],
  });
  await sleep(2);
  await tx.commit();
}
client.close();
