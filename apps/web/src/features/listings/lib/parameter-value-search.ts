/**
 * Parameter value search helpers (#4616)
 *
 * A parameter marked `valueSearch` has a value list too long to send, so the
 * wizard cannot check a typed value against it locally. These helpers decide,
 * from a search answer, whether the typed text IS one of the list's entries.
 *
 * The comparison folds case, diacritics and spaces the same way the Mirakl
 * plugin's search does (`mirakl-value-search.policy.ts`), so "lodz" and
 * "Łódź" are the same name on both sides.
 *
 * @module apps/web/src/features/listings/lib
 */
import type { CategoryParameterDictionaryEntry } from '../api/listings.types';

export function foldValueLabel(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The entry whose label is the typed text, or `undefined` when none is. */
export function findListedEntry(
  entries: readonly CategoryParameterDictionaryEntry[],
  text: string,
): CategoryParameterDictionaryEntry | undefined {
  const needle = foldValueLabel(text);
  if (!needle) return undefined;
  return entries.find((entry) => foldValueLabel(entry.value) === needle);
}
