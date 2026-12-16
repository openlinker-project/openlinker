/**
 * useNavCounts
 *
 * Fans out the existing feature list-queries to surface a count badge
 * per nav item in the AppShell sidebar. No new backend endpoint — each
 * probe hits the existing list endpoint with `{ limit: 1 }`, so the
 * payload is small.
 *
 * A probe has its own query key: the list pages read `rows` and `count`
 * keys with their own filters, so loading a list never writes into the
 * probe. The sidebar is always mounted, so the probe never refetches on
 * navigation either. {@link useNavCountResync} closes that gap: a list
 * page that loads its first page or its total refetches the probe, so the
 * badge agrees with the list the operator just opened (#4577).
 *
 * Each count is `null` while its query is loading or in error so the
 * sidebar can render an empty slot instead of an arbitrary placeholder.
 * Failure counts (jobs, webhooks) are scoped to the terminal states that
 * need operator attention ('dead' / 'failed' / 'deadlettered').
 *
 * The two order attention counts (#4551) read the summary endpoints the
 * failed-orders and dispatch-risk pages are built on, with the same scope, so
 * the badge and the page agree: failed = `awaitingMapping` (the page lists
 * `recordStatus = awaiting_mapping`), dispatch risk = `overdue + atRisk` of
 * non-cancelled orders (the page's two warning tabs).
 */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useConnectionsQuery } from '../../features/connections/hooks/use-connections-query';
import { customersQueryKeys } from '../../features/customers/api/customers.query-keys';
import { useCustomersQuery } from '../../features/customers/hooks/use-customers-query';
import { listingsQueryKeys } from '../../features/listings/api/listings.query-keys';
import { useListingsQuery } from '../../features/listings/hooks/use-listings-query';
import { ordersQueryKeys } from '../../features/orders/api/orders.query-keys';
import { useOrderSlaSummaryQuery } from '../../features/orders/hooks/use-order-sla-summary-query';
import { useOrderStatusSummaryQuery } from '../../features/orders/hooks/use-order-status-summary-query';
import { useOrdersQuery } from '../../features/orders/hooks/use-orders-query';
import { useSyncJobsQuery } from '../../features/sync-jobs/hooks/use-sync-jobs-query';
import { useWebhookDeliveriesQuery } from '../../features/webhook-deliveries/hooks/use-webhook-deliveries-query';

export interface NavCounts {
  connections: number | null;
  customers: number | null;
  dispatchRisk: number | null;
  failedOrders: number | null;
  jobsFailed: number | null;
  listings: number | null;
  orders: number | null;
  webhooksFailed: number | null;
}

const PROBE = { limit: 1 } as const;
const NOT_CANCELLED = { cancelled: false } as const;

/**
 * The youngest a probe may be and still be refetched by a list read.
 *
 * One list visit fires its rows and count reads in a burst, and a filter
 * input refetches the rows on every debounced keystroke. Without a floor
 * each of those would re-run the unfiltered count behind the probe.
 */
export const NAV_COUNT_RESYNC_MIN_AGE_MS = 5_000;

/**
 * True for the two reads a list page makes when it loads: the first page of
 * its rows, and its total.
 *
 * A later page says nothing new about the total, and a `list` read is a
 * scoped lookup on a detail page or in a dialog. Either one would re-run the
 * unfiltered count behind the probe for a change no operator can see. The
 * probe is a `list` read too, so it never refetches itself.
 */
function isListPageLoad(read: unknown, pagination: unknown): boolean {
  if (read === 'count') return true;
  return read === 'rows' && !isLaterPage(pagination);
}

function isLaterPage(pagination: unknown): boolean {
  return (
    typeof pagination === 'object' &&
    pagination !== null &&
    'offset' in pagination &&
    typeof pagination.offset === 'number' &&
    pagination.offset > 0
  );
}

/** Probe key per resource, keyed by the resource's first query-key segment. */
const RESYNCED_PROBES: ReadonlyMap<unknown, readonly unknown[]> = new Map<unknown, readonly unknown[]>([
  [ordersQueryKeys.all[0], ordersQueryKeys.list(undefined, PROBE)],
  [customersQueryKeys.all[0], customersQueryKeys.list(undefined, PROBE)],
  [listingsQueryKeys.all[0], listingsQueryKeys.list(undefined, PROBE)],
]);

function useNavCountResync(): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    return cache.subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      const [resource, read, , pagination] = event.query.queryKey;
      const probeKey = RESYNCED_PROBES.get(resource);
      if (!probeKey || !isListPageLoad(read, pagination)) return;

      const probe = cache.find({ queryKey: probeKey, exact: true });
      if (!probe || probe.state.fetchStatus === 'fetching') return;
      if (Date.now() - probe.state.dataUpdatedAt < NAV_COUNT_RESYNC_MIN_AGE_MS) return;

      void queryClient.invalidateQueries(
        { queryKey: probeKey, exact: true },
        { cancelRefetch: false },
      );
    });
  }, [queryClient]);
}

export function useNavCounts(): NavCounts {
  useNavCountResync();
  const connections = useConnectionsQuery();
  const orders = useOrdersQuery(undefined, PROBE);
  const customers = useCustomersQuery(undefined, PROBE);
  const listings = useListingsQuery(undefined, PROBE);
  const jobsFailed = useSyncJobsQuery({ status: 'dead' }, PROBE);
  const webhooksFailed = useWebhookDeliveriesQuery({ status: 'failed' }, PROBE);
  const statusSummary = useOrderStatusSummaryQuery();
  const slaSummary = useOrderSlaSummaryQuery(NOT_CANCELLED);

  return {
    connections: connections.data?.length ?? null,
    orders: orders.data?.total ?? null,
    customers: customers.data?.total ?? null,
    listings: listings.data?.total ?? null,
    jobsFailed: jobsFailed.data?.total ?? null,
    webhooksFailed: webhooksFailed.data?.total ?? null,
    failedOrders: statusSummary.data?.awaitingMapping ?? null,
    dispatchRisk: slaSummary.data ? slaSummary.data.overdue + slaSummary.data.atRisk : null,
  };
}
