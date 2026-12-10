// Text keys for sorting, filtering and search. One function, used by the
// database (stored `*_key` columns, the FTS index) and by the in-memory store,
// so both order and match the same way.

const COMBINING = /\p{M}+/gu;
const SPACES = /\s+/g;

/**
 * Lower case, no diacritics, single spaces. Turkish dotless ı and dotted İ fold
 * to i, which Unicode decomposition alone does not do.
 */
export function normalise(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replaceAll("ı", "i")
    .replaceAll("İ", "i")
    .normalize("NFKD")
    .replace(COMBINING, "")
    .toLowerCase()
    .replace(SPACES, " ")
    .trim();
}

/** Words of a normalised query, for prefix search. */
export function searchTerms(query: string): string[] {
  return normalise(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}
