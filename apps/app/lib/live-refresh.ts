// Live refresh: follow the change feed (GET /v1/events?since=) from its head
// and say when something changed that this tab did not do. The app then
// refetches what is on screen (lib/app-state.tsx). Webhooks or a stream can
// replace the polling later without the screens noticing.

import type { DataAdapter } from "./data";

export const FEED_PAGE = 500;

export interface FeedFollower {
  /** Reads what is new. True when an event came from a command `isOwn` does not know. */
  tick(): Promise<boolean>;
}

export function followFeed(
  adapter: Pick<DataAdapter, "changesSince">,
  isOwn: (commandId: string) => boolean,
): FeedFollower {
  let cursor: number | null = null;
  return {
    async tick() {
      if (cursor === null) {
        // Start from the head: what happened before the page loaded is already on screen.
        cursor = (await adapter.changesSince(0, 1)).head;
        return false;
      }
      let foreign = false;
      for (;;) {
        const page = await adapter.changesSince(cursor, FEED_PAGE);
        cursor = page.next;
        if (page.events.some((e) => !isOwn(e.commandId))) foreign = true;
        if (page.events.length < FEED_PAGE) return foreign;
      }
    },
  };
}
