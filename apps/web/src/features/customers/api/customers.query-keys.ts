import { hasNoFilter, isFirstPage } from '../../../shared/api/list-load';
import type { CustomerFilters, CustomerPagination } from './customers.types';

export const customersQueryKeys = {
  all: ['customers'] as const,
  list: (filters?: CustomerFilters, pagination?: CustomerPagination) =>
    ['customers', 'list', filters ?? {}, pagination ?? {}] as const,
  /**
   * The two-stage total (#2947). Carries NO pagination on purpose: the answer
   * depends on the filters alone, so paging reuses one cached count instead of
   * recomputing the aggregate per page.
   */
  /** The rows-only page (#2947) - a different response shape, so a different key. */
  rows: (filters?: CustomerFilters, pagination?: CustomerPagination) =>
    ['customers', 'rows', filters ?? {}, pagination ?? {}] as const,
  count: (filters?: CustomerFilters) => ['customers', 'count', filters ?? {}] as const,
  detail: (id: string) => ['customers', 'detail', id] as const,
};

/**
 * True for a read the customers list makes when it opens unfiltered: the first
 * page of `rows`, or the `count`, with no search or source filter (#4577).
 * See `isUnfilteredOrdersListLoad`.
 */
export function isUnfilteredCustomersListLoad(queryKey: readonly unknown[]): boolean {
  const [resource, read, filters, pagination] = queryKey;
  if (resource !== customersQueryKeys.all[0]) return false;
  if (read !== 'rows' && read !== 'count') return false;
  return isFirstPage(pagination) && hasNoFilter(filters);
}
