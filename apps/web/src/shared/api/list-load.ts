/**
 * List-load key predicates
 *
 * Small pure checks the `*.query-keys.ts` files use to say whether a cached
 * read is a list page opening unfiltered (#4577). They take `unknown` because
 * they read segments back out of a query key, which TanStack types loosely.
 *
 * @module shared/api
 */

/** True unless `pagination` carries an `offset` past the first page. */
export function isFirstPage(pagination: unknown): boolean {
  return !(
    typeof pagination === 'object' &&
    pagination !== null &&
    'offset' in pagination &&
    typeof pagination.offset === 'number' &&
    pagination.offset > 0
  );
}

/**
 * True when `filters` narrows nothing: every field outside `ignored` is unset.
 * A list page builds its filters with `undefined` for an empty input, so an
 * undefined value counts as unset.
 */
export function hasNoFilter(filters: unknown, ignored: readonly string[] = []): boolean {
  if (typeof filters !== 'object' || filters === null) return filters === undefined;
  return Object.entries(filters).every(([key, value]) => value === undefined || ignored.includes(key));
}
