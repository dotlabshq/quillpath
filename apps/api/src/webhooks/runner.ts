// Webhook delivery inside the api process (B6), until the worker exists (B8):
// every interval, for each org with an active webhook, one delivery run
// (core's `runWebhooks`: schedule new events as jobs, send due jobs, retry,
// disable). Off unless WEBHOOKS_DELIVER=1 (see main.ts). A pass takes a few
// orgs at a time, and each org's run has a time budget, so one slow receiver
// delays only its own org. Passes run one at a time; a crash mid-delivery
// leaves the job leased, and the next run takes it after the lease.

import { createServices, listDirectory, type WebhookSender } from "@quillpath/core";
import { forOrg, orgsWithActiveWebhooks, type Database } from "@quillpath/db";

export interface RunnerOptions {
  db: Database;
  send: WebhookSender;
  intervalMs?: number;
  now?: () => Date;
  /** Orgs delivered at once (default 4). */
  concurrency?: number;
  /** One org's time budget per pass, in ms (default 20 s). */
  orgBudgetMs?: number;
}

/** One pass over every org with an active webhook. Exported for tests. */
export async function deliverOnce(options: RunnerOptions): Promise<number> {
  const services = createServices({
    open: (orgId) => forOrg(options.db, orgId),
    // Deliveries read no teammates.
    directory: listDirectory(async () => []),
    webhooks: { send: options.send },
    ...(options.now ? { now: options.now } : {}),
  });
  let sent = 0;
  const queue = [...(await orgsWithActiveWebhooks(options.db))];
  const one = async (orgId: string) => {
    try {
      const run = await services.runWebhooks(
        { orgId, actor: { id: "webhooks", type: "system" } },
        { workerId: `api-${process.pid}`, budgetMs: options.orgBudgetMs ?? 20_000 },
      );
      sent += run.delivered + run.failed;
      for (const id of run.disabled)
        console.warn(`webhooks: disabled ${id} after repeated failure`);
    } catch (err) {
      console.error(`webhooks: run failed for an org (${(err as Error).name})`);
    }
  };
  const lanes = Array.from({ length: Math.max(1, options.concurrency ?? 4) }, async () => {
    for (let orgId = queue.shift(); orgId; orgId = queue.shift()) await one(orgId);
  });
  await Promise.all(lanes);
  return sent;
}

export function startWebhookDelivery(options: RunnerOptions): () => void {
  const interval = options.intervalMs ?? 5_000;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    await deliverOnce(options).catch(() => undefined);
    if (!stopped) timer = setTimeout(() => void tick(), interval);
  };
  timer = setTimeout(() => void tick(), interval);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
