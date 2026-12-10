// The website's copy for a locale. English only for now; Turkish follows as tr.ts with the
// same SiteCopy type.

import { en, type SiteCopy } from "./en";

export { SITE, type Block, type DocPage, type DocSection, type Plan, type SiteCopy } from "./en";

export function siteCopy(): SiteCopy {
  return en;
}
