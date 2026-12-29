/**
 * Base Wire Policy
 *
 * Pure readers for the two PHP habits of Base's JSON: an empty map sent as `[]`,
 * and a number sent as a string.
 *
 * @module libs/integrations/baselinker/src/domain/policies
 */
import type { BaselinkerMap } from '../types/baselinker-api.types';

/** The entries of a PHP map. Anything that is not a map or a list yields none. */
export function baselinkerEntries<T>(map: BaselinkerMap<T> | null | undefined): Array<[string, T]> {
  return typeof map === 'object' && map !== null ? Object.entries(map) : [];
}

/** A finite number, or `undefined` for anything absent or not numeric. Keeps `0`. */
export function parseBaselinkerNumber(raw: unknown): number | undefined {
  if (typeof raw === 'string' ? raw.trim() === '' : typeof raw !== 'number') {
    return undefined;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** A positive number. Base writes `0` for a price, weight or size nobody entered. */
export function parsePositiveBaselinkerNumber(raw: unknown): number | undefined {
  const value = parseBaselinkerNumber(raw);
  return value !== undefined && value > 0 ? value : undefined;
}

/** Trimmed text, or `null` when there is none. */
export function nonBlank(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return null;
  }
  const text = String(raw).trim();
  return text.length > 0 ? text : null;
}
