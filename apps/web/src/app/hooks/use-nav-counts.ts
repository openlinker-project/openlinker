/**
 * useNavCounts
 *
 * Fans out the existing feature list-queries to surface a count badge
 * per nav item in the AppShell sidebar. No new backend endpoint — each
 * probe hits the existing list endpoint with `{ limit: 1 }`, so the
 * payload is small and TanStack Query dedupes against list-page visits
 * via matching query keys.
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
import { useConnectionsQuery } from '../../features/connections/hooks/use-connections-query';
import { useCustomersQuery } from '../../features/customers/hooks/use-customers-query';
import { useListingsQuery } from '../../features/listings/hooks/use-listings-query';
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

export function useNavCounts(): NavCounts {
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
