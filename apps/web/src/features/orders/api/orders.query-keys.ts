import type {
  OrderFilters,
  OrderPagination,
  OrderHealthSummaryFilters,
  OrderPipelineSummaryFilters,
} from './orders.types';
import { hasNoFilter, isFirstPage } from '../../../shared/api/list-load';

export const ordersQueryKeys = {
  all: ['orders'] as const,
  list: (filters?: OrderFilters, pagination?: OrderPagination) =>
    ['orders', 'list', filters ?? {}, pagination ?? {}] as const,
  /** The rows-only page (#2947) - a different response shape, so a different key. */
  rows: (filters?: OrderFilters, pagination?: OrderPagination) =>
    ['orders', 'rows', filters ?? {}, pagination ?? {}] as const,
  /**
   * The two-stage total (#2947). Carries neither pagination NOR sort, so paging
   * or re-sorting reuses one cached count instead of re-running the 142 ms
   * aggregate #2843 measured.
   *
   * Dropping `sort`/`dir` is not cosmetic (#2957 review, I3). They live inside
   * `OrderFilters` and this page always populates them, so leaving them in the
   * key minted a fresh cache entry - and a fresh request - on every
   * column-header click, blanking a known total to `20+` for at least the
   * debounce while re-answering a question a re-sort cannot change. Membership
   * is what a count is about; presentation is not.
   */
  count: (filters?: OrderFilters) => ['orders', 'count', orderMembershipFilters(filters)] as const,
  statusSummary: (filters?: OrderHealthSummaryFilters) =>
    ['orders', 'status-summary', filters ?? {}] as const,
  slaSummary: (filters?: OrderHealthSummaryFilters) =>
    ['orders', 'sla-summary', filters ?? {}] as const,
  lifecycleSummary: (filters?: OrderHealthSummaryFilters) =>
    ['orders', 'lifecycle-summary', filters ?? {}] as const,
  pipelineSummary: (filters?: OrderPipelineSummaryFilters) =>
    ['orders', 'pipeline-summary', filters ?? {}] as const,
  detail: (internalOrderId: string) => ['orders', 'detail', internalOrderId] as const,
  /** An order's operator changes: cancel requests and credit proposals (#3541). */
  changes: (internalOrderId: string) => ['orders', 'changes', internalOrderId] as const,
  /** Refunds the operator confirmed against one order (#3541). */
  refunds: (internalOrderId: string) => ['orders', 'refunds', internalOrderId] as const,
  /** Cost at order time per line (#3588). */
  lineCosts: (internalOrderId: string) => ['orders', 'line-costs', internalOrderId] as const,
  unmatchedLines: (internalOrderId: string) =>
    ['orders', 'unmatched-lines', internalOrderId] as const,
  /** Document-email attempts for the Activity timeline (#3551). */
  documentEmails: (internalOrderId: string) =>
    ['orders', 'document-emails', internalOrderId] as const,
  /** An order's notes (#3531). */
  notes: (internalOrderId: string) => ['orders', 'notes', internalOrderId] as const,
  /** The workspace tag vocabulary (#3532). */
  tags: () => ['orders', 'tags'] as const,
  /** Tag ids assigned to one order (#3532). */
  orderTags: (internalOrderId: string) => ['orders', 'order-tags', internalOrderId] as const,
  /** The caller's saved column presets (#3530). */
  columnPresets: () => ['orders', 'column-presets'] as const,
  /** The workspace-default column preset (#3530, D32). */
  workspaceDefaultColumnPreset: () => ['orders', 'column-presets', 'workspace-default'] as const,
  /** One export run's status (#3534). */
  exportRun: (runId: string) => ['orders', 'export', runId] as const,
};

/**
 * The filters that decide MEMBERSHIP, i.e. everything except presentation.
 *
 * `sort` and `dir` are fields of `OrderFilters` and this page always populates
 * them, so leaving them in a count's key or URL mints a fresh cache entry and a
 * fresh request on every column-header click - re-answering a question a
 * re-sort cannot change (#2957 review, I3).
 *
 * Exported so the query key and the request URL narrow through ONE function: a
 * key that claims to ignore the sort while the URL still carries it makes two
 * identical answers look like two different requests.
 *
 * Note this narrows an EXISTING pair of fields rather than guarding against a
 * future one. `buildQuery` in `orders.api.ts` enumerates, so a new filter must
 * still be added there by hand; the listings sibling carries a compile-time
 * exhaustiveness map for that reason (#2957 review round 4, I1).
 */
export function orderMembershipFilters(filters?: OrderFilters): Omit<OrderFilters, 'sort' | 'dir'> {
  if (!filters) return {};
  const membership: Omit<OrderFilters, 'sort' | 'dir'> = { ...filters };
  delete (membership as Partial<OrderFilters>).sort;
  delete (membership as Partial<OrderFilters>).dir;
  return membership;
}

/**
 * True for a read the orders list makes when it opens unfiltered: the first
 * page of `rows`, or the `count`, with no membership filter (#4577).
 *
 * The sidebar badge resyncs its probe on this. A later page, a filtered or
 * searched read, and a scoped `list` lookup cannot change the unfiltered
 * total, so they are left out. Lives beside the factory so the key layout is
 * read in one place.
 */
export function isUnfilteredOrdersListLoad(queryKey: readonly unknown[]): boolean {
  const [resource, read, filters, pagination] = queryKey;
  if (resource !== ordersQueryKeys.all[0]) return false;
  if (read !== 'rows' && read !== 'count') return false;
  return isFirstPage(pagination) && hasNoFilter(filters, ['sort', 'dir']);
}
