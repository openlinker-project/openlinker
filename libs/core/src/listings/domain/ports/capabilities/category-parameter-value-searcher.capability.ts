/**
 * Category Parameter Value Searcher Capability
 *
 * Optional sub-capability of `OfferManagerPort` (#4616). A dictionary can be
 * too long to send to the wizard in full (Empik: 15 584 producers, 89 153
 * brands). The adapter then marks the parameter `valueSearch: true` and sends
 * no dictionary, and the wizard asks this capability for the entries that
 * match what the operator types.
 *
 * Guard-only, like `CategoryBrowser`: it is not in `CoreCapabilityValues` and
 * is resolved by narrowing the dispatched `OfferManager` adapter.
 *
 * @module libs/core/src/listings/domain/ports/capabilities
 */
import type { CategoryParameterDictionaryEntry } from '../../types/category-parameter.types';
import type { OfferManagerPort } from '../offer-manager.port';

export interface CategoryParameterValueSearchInput {
  categoryId: string;
  parameterId: string;
  /** Text the operator typed. Matched as a case- and diacritic-insensitive substring. */
  query: string;
  /** Most entries to return. */
  limit: number;
}

export interface CategoryParameterValueSearcher {
  /**
   * The parameter's entries whose label contains `query`, labels that start
   * with it first. An unknown parameter, or one without a value list, answers
   * an empty list.
   */
  searchParameterValues(
    input: CategoryParameterValueSearchInput,
  ): Promise<CategoryParameterDictionaryEntry[]>;
}

export function isCategoryParameterValueSearcher(
  adapter: OfferManagerPort,
): adapter is OfferManagerPort & CategoryParameterValueSearcher {
  return (
    typeof (adapter as Partial<CategoryParameterValueSearcher>).searchParameterValues === 'function'
  );
}
