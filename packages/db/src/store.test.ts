import { storeSuite } from "@quillpath/core/testing";
import { forOrg } from "./org.ts";
import { openTempDatabase } from "./testing.ts";

storeSuite("sqlite store (fts5)", async () => {
  const t = await openTempDatabase();
  return { open: (orgId) => forOrg(t.db, orgId), cleanup: t.cleanup };
});

storeSuite("sqlite store (substring fallback)", async () => {
  const t = await openTempDatabase({ search: false });
  return { open: (orgId) => forOrg(t.db, orgId), cleanup: t.cleanup };
});
