import { createMemoryDatabase, memoryStore } from "./memory-store.js";
import { storeSuite } from "./testing/store-suite.js";

storeSuite("memory store", async () => {
  const db = createMemoryDatabase();
  return { open: (orgId) => memoryStore(db, orgId) };
});
