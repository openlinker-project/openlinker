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
 * read that succeeds for the same resource refetches the probe, so the
 * badge agrees with the list the operator just opened (#4577).
 *
 * Each count is `null` while its query is loading or in error so the
 * sidebar can render an empty slot instead of an arbitrary placeholder.
 * Failure counts (jobs, webhooks) are scoped to the terminal states that
 * need operator attention ('dead' / 'failed' / 'deadlettered').
 */
import { useEffect } from 'react';
import { hashKey, useQueryClient } from '@tanstack/react-query';
import { useConnectionsQuery } from '../../features/connections/hooks/use-connections-query';
import { customersQueryKeys } from '../../features/customers/api/customers.query-keys';
import { useCustomersQuery } from '../../features/customers/hooks/use-customers-query';
import { listingsQueryKeys } from '../../features/listings/api/listings.query-keys';
import { useListingsQuery } from '../../features/listings/hooks/use-listings-query';
import { ordersQueryKeys } from '../../features/orders/api/orders.query-keys';
import { useOrdersQuery } from '../../features/orders/hooks/use-orders-query';
import { useSyncJobsQuery } from '../../features/sync-jobs/hooks/use-sync-jobs-query';
import { useWebhookDeliveriesQuery } from '../../features/webhook-deliveries/hooks/use-webhook-deliveries-query';

export interface NavCounts {
  connections: number | null;
  customers: number | null;
  jobsFailed: number | null;
  listings: number | null;
  orders: number | null;
  webhooksFailed: number | null;
}

const PROBE = { limit: 1 } as const;

/**
 * The youngest a probe may be and still be refetched by a list read.
 *
 * One list visit fires its rows, count and summary reads in a burst, and a
 * filter input refetches the rows on every debounced keystroke. Without a
 * floor each of those would re-run the unfiltered count behind the probe.
 */
export const NAV_COUNT_RESYNC_MIN_AGE_MS = 5_000;

/** The list reads whose success means the resource's total may have moved. */
const LIST_READS: ReadonlySet<unknown> = new Set(['list', 'rows', 'count']);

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
      const [resource, read] = event.query.queryKey;
      const probeKey = RESYNCED_PROBES.get(resource);
      if (!probeKey || !LIST_READS.has(read)) return;
      if (event.query.queryHash === hashKey(probeKey)) return;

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

  return {
    connections: connections.data?.length ?? null,
    orders: orders.data?.total ?? null,
    customers: customers.data?.total ?? null,
    listings: listings.data?.total ?? null,
    jobsFailed: jobsFailed.data?.total ?? null,
    webhooksFailed: webhooksFailed.data?.total ?? null,
  };
}
