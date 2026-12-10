// The one place screens get data from. NEXT_PUBLIC_DATA=mock|live picks the
// implementation (NEXT_PUBLIC_DATA_MODE, B2's name, is still read). Mock is the
// default, so `pnpm dev` works without an api; live calls the REST api through
// the web's same-origin /v1 proxy.

import type { DataAdapter } from "./adapter";
import { createLiveAdapter } from "./live";
import { createMockAdapter } from "./mock/store";
import { ORG_TEAM } from "./mock/seed";

export * from "./adapter";

export type DataMode = "mock" | "live";

export function dataModeOf(value: string | undefined): DataMode {
  return value === "live" ? "live" : "mock";
}

// Inlined by Next at build time: each NEXT_PUBLIC_ name must be written out.
export const DATA_MODE: DataMode = dataModeOf(
  process.env.NEXT_PUBLIC_DATA ?? process.env.NEXT_PUBLIC_DATA_MODE,
);

/** The workspace a mock session opens. Live, the server picks it (lib/server/gate.ts). */
export const MOCK_WORKSPACE = ORG_TEAM;

const cache = new Map<string, DataAdapter>();

/** One adapter per workspace; the mock keeps each workspace's state while the page lives. */
export function adapterFor(orgId: string): DataAdapter {
  let adapter = cache.get(orgId);
  if (!adapter) {
    adapter = DATA_MODE === "live" ? createLiveAdapter({ orgId }) : createMockAdapter({ orgId });
    cache.set(orgId, adapter);
  }
  return adapter;
}

/** Drops a workspace's mock state, so the next adapterFor() starts from the seed. */
export function resetWorkspace(orgId: string): void {
  cache.delete(orgId);
}
