// Settings a deployment may change.

/** Rows per page in the list view (UX.md: configurable; the prototype shows 8). */
export const LIST_PAGE_SIZE = Number(process.env.NEXT_PUBLIC_LIST_PAGE_SIZE) || 8;

/** Sheets shown per pile before the rest collapse into a block (UX.md). */
export const PILE_VISIBLE = 7;

/** Past this many days waiting, a sheet's day count turns red (UX.md). */
export const OLD_AFTER_DAYS = 10;
