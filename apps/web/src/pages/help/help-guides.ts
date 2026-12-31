/**
 * Help page arrangement
 *
 * The pure rule behind the Help page: filter the guides by the typed query, put
 * the guides for the page the operator came from first, and group the rest by
 * area in a fixed order.
 *
 * @module pages/help
 */
import { filterByQuery } from '../../shared/lib/client-search';

export const HelpAreaValues = ['connections', 'orders', 'products', 'stock', 'sales', 'analytics'] as const;
export type HelpArea = (typeof HelpAreaValues)[number];

export interface HelpEntryMeta {
  id: string;
  area: HelpArea;
  /** Path prefixes this guide belongs to, matched against the page the operator came from. */
  for: readonly string[];
  /** Everything the search box matches against. */
  searchText: string;
}

export interface HelpArrangement<T> {
  /** Guides for the page the operator came from, in declaration order. */
  here: T[];
  groups: { area: HelpArea; entries: T[] }[];
}

/**
 * Whether `path` is `prefix` or below it, segment-wise. A prefix ending in `/`
 * matches only paths below it (an order's detail page, not the list).
 */
export function pathBelongsTo(path: string, prefix: string): boolean {
  if (prefix.endsWith('/')) return path.startsWith(prefix) && path.length > prefix.length;
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function arrangeHelpEntries<T extends HelpEntryMeta>(
  entries: readonly T[],
  query: string,
  from: string | null,
): HelpArrangement<T> {
  const shown = filterByQuery(entries, query, (e) => e.searchText);
  const here = from === null ? [] : shown.filter((e) => e.for.some((p) => pathBelongsTo(from, p)));
  const rest = shown.filter((e) => !here.includes(e));
  const groups = HelpAreaValues.map((area) => ({ area, entries: rest.filter((e) => e.area === area) })).filter(
    (g) => g.entries.length > 0,
  );
  return { here, groups };
}
