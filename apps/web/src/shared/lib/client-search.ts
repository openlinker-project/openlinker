/**
 * Client-side list search
 *
 * The one threshold and the one match rule shared by `useClientList`,
 * `OverflowChips` / `CollapsibleList` and `SearchableSelect`, so the three
 * cannot drift into showing a search box at different list lengths or matching
 * a query differently.
 *
 * @module shared/lib
 */

/** A list longer than this many items gets a search box. */
export const CLIENT_SEARCH_THRESHOLD = 10;

/** Normalises a typed query: trimmed and lower-cased; empty means "no filter". */
export function normaliseQuery(query: string): string {
  return query.trim().toLowerCase();
}

/** Case-insensitive substring match against an already-normalised query. */
export function matchesQuery(text: string, normalisedQuery: string): boolean {
  return normalisedQuery === '' || text.toLowerCase().includes(normalisedQuery);
}

/** Items whose search text contains the query; a copy of all items when the query is empty. */
export function filterByQuery<T>(items: readonly T[], query: string, searchText: (item: T) => string): T[] {
  const q = normaliseQuery(query);
  return q ? items.filter((item) => matchesQuery(searchText(item), q)) : [...items];
}
