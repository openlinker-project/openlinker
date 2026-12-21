/**
 * Mirakl Value Search Policy
 *
 * Finds the entries of a VL11 value list that match what the operator types
 * (#4616). Empik's producer and brand lists are too long to send to the
 * wizard, so the wizard asks for the matches instead.
 *
 * The match is a substring of the label, case- and diacritic-insensitive
 * ("lodz" finds "Łódź"). Exact matches come first, then labels that start
 * with the query, then the rest, each group in list order.
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */
import type { CategoryParameterDictionaryEntry } from '@openlinker/core/listings';
import type { MiraklValueListEntry } from '../types/mirakl-catalog.types';

/** Lowercase, no diacritics, single spaces. `ł` has no decomposition, so it is mapped by hand. */
export function foldMiraklLabel(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchMiraklValueList(
  values: readonly MiraklValueListEntry[],
  query: string,
  limit: number
): CategoryParameterDictionaryEntry[] {
  const needle = foldMiraklLabel(query);
  if (!needle || limit <= 0) {
    return [];
  }
  const exact: CategoryParameterDictionaryEntry[] = [];
  const prefix: CategoryParameterDictionaryEntry[] = [];
  const contains: CategoryParameterDictionaryEntry[] = [];
  for (const value of values) {
    if (!value.code) continue;
    const label = value.label?.trim() || value.code;
    const folded = foldMiraklLabel(label);
    const index = folded.indexOf(needle);
    if (index < 0) continue;
    const entry = { id: value.code, value: label };
    if (folded === needle) exact.push(entry);
    else if (index === 0) prefix.push(entry);
    else if (contains.length < limit) contains.push(entry);
  }
  return [...exact, ...prefix, ...contains].slice(0, limit);
}
