import type { ReactElement, ReactNode } from 'react';
import { waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../test/test-utils';
import { useCustomerRowsQuery } from '../../features/customers/hooks/use-customers-query';
import { useListingRowsQuery } from '../../features/listings/hooks/use-listings-query';
import { useOrderRowsQuery, useOrdersQuery } from '../../features/orders/hooks/use-orders-query';
import { NAV_COUNT_RESYNC_MIN_AGE_MS, useNavCounts, type NavCounts } from './use-nav-counts';

function Probe({ onCounts }: { onCounts: (counts: NavCounts) => void }): null {
  const counts = useNavCounts();
  onCounts(counts);
  return null;
}

function OrdersListRead({
  offset = 0,
  search,
  onSettled,
}: {
  offset?: number;
  search?: string;
  onSettled?: () => void;
}): null {
  const rows = useOrderRowsQuery({ sort: 'placedAt', dir: 'desc', search }, { limit: 50, offset });
  if (rows.isSuccess) onSettled?.();
  return null;
}

// The filters each list page builds on an unfiltered landing, so the resync
// is pinned to the key shape the page really reads.
function CustomersListRead(): null {
  useCustomerRowsQuery({ search: undefined, lastSourceConnectionId: undefined }, { limit: 50, offset: 0 });
  return null;
}

function ListingsListRead(): null {
  useListingRowsQuery(
    { search: undefined, connectionId: undefined, lifecycle: 'Active', includeLifecycleCounts: true },
    { limit: 50, offset: 0 },
  );
  return null;
}

const CUSTOMER_ORDERS_FILTER = { customerId: 'ol_customer_1' };
const CUSTOMER_ORDERS_PAGE = { limit: 1, offset: 0 };

function CustomerOrdersLookup({ onSettled }: { onSettled: () => void }): null {
  const lookup = useOrdersQuery(CUSTOMER_ORDERS_FILTER, CUSTOMER_ORDERS_PAGE);
  if (lookup.isSuccess) onSettled();
  return null;
}

function SidebarWithList({
  list,
  onCounts,
}: {
  list: ReactNode;
  onCounts: (counts: NavCounts) => void;
}): ReactElement {
  return (
    <>
      <Probe onCounts={onCounts} />
      {list}
    </>
  );
}

describe('useNavCounts', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('returns null for every count while queries are loading', () => {
    const snapshots: NavCounts[] = [];
    const apiClient = createMockApiClient();
    renderWithProviders(<Probe onCounts={(c) => snapshots.push(c)} />, { apiClient });

    expect(snapshots[0]).toEqual({
      connections: null,
      customers: null,
      dispatchRisk: null,
      failedOrders: null,
      jobsFailed: null,
      listings: null,
      orders: null,
      priceChanges: null,
      webhooksFailed: null,
    });
  });

  it('maps totals from feature queries once they settle', async () => {
    const snapshots: NavCounts[] = [];
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          { id: 'c1' },
          { id: 'c2' },
          { id: 'c3' },
        ]),
      },
      orders: {
        list: vi.fn().mockResolvedValue({ items: [], total: 42, limit: 1, offset: 0 }),
      },
      customers: {
        list: vi.fn().mockResolvedValue({ items: [], total: 12, limit: 1, offset: 0 }),
      },
      listings: {
        list: vi.fn().mockResolvedValue({
          items: [],
          total: 5,
          limit: 1,
          offset: 0,
          lifecycleCounts: { Active: 5, Invalid: 0, Draft: 0, Ended: 0, Unsynced: 0 },
        }),
      },
      syncJobs: {
        list: vi.fn().mockResolvedValue({ items: [], total: 9, limit: 1, offset: 0 }),
      },
      webhookDeliveries: {
        list: vi.fn().mockResolvedValue({ items: [], total: 4, limit: 1, offset: 0 }),
      },
    });

    renderWithProviders(<Probe onCounts={(c) => snapshots.push(c)} />, { apiClient });

    await waitFor(() => {
      const latest = snapshots[snapshots.length - 1];
      expect(latest.connections).toBe(3);
      expect(latest.orders).toBe(42);
      expect(latest.customers).toBe(12);
      expect(latest.listings).toBe(5);
      expect(latest.jobsFailed).toBe(9);
      expect(latest.webhooksFailed).toBe(4);
    });
  });

  it('reads failed orders and dispatch risk from the summaries their pages use (#4551)', async () => {
    const snapshots: NavCounts[] = [];
    const slaSummary = vi
      .fn()
      .mockResolvedValue({ total: 10, onTrack: 5, atRisk: 3, overdue: 2, none: 0 });
    const apiClient = createMockApiClient({
      orders: {
        statusSummary: vi.fn().mockResolvedValue({
          total: 10,
          awaitingMapping: 4,
          needsAttention: 1,
          synced: 5,
          awaitingDispatch: 0,
        }),
        slaSummary,
      },
    });

    renderWithProviders(<Probe onCounts={(c) => snapshots.push(c)} />, { apiClient });

    await waitFor(() => {
      const latest = snapshots[snapshots.length - 1];
      expect(latest.failedOrders).toBe(4);
      // Overdue plus at risk: the dispatch-risk page's two warning tabs.
      expect(latest.dispatchRisk).toBe(5);
    });
    // Same scope as the dispatch-risk page, so a cancelled order never counts.
    expect(slaSummary).toHaveBeenCalledWith({ cancelled: false });
  });

  it('keeps the failing probe at null while the others settle', async () => {
    const snapshots: NavCounts[] = [];
    const apiClient = createMockApiClient({
      orders: {
        list: vi.fn().mockResolvedValue({ items: [], total: 20, limit: 1, offset: 0 }),
      },
      syncJobs: {
        list: vi.fn().mockRejectedValue(new Error('scheduler down')),
      },
    });

    renderWithProviders(<Probe onCounts={(c) => snapshots.push(c)} />, { apiClient });

    await waitFor(() => {
      const latest = snapshots[snapshots.length - 1];
      expect(latest.orders).toBe(20);
      expect(latest.jobsFailed).toBeNull();
    });
  });

  it('passes `{ limit: 1 }` to paginated probes to keep payloads small', async () => {
    const ordersList = vi.fn().mockResolvedValue({ items: [], total: 0, limit: 1, offset: 0 });
    const apiClient = createMockApiClient({
      orders: { list: ordersList },
    });

    renderWithProviders(<Probe onCounts={() => {}} />, { apiClient });

    await waitFor(() => expect(ordersList).toHaveBeenCalled());
    expect(ordersList).toHaveBeenCalledWith(undefined, { limit: 1 });
  });

  it.each([
    { resource: 'orders', list: <OrdersListRead /> },
    { resource: 'customers', list: <CustomersListRead /> },
    { resource: 'listings', list: <ListingsListRead /> },
  ] as const)('shows the new $resource total once its list loads after an import', async ({ resource, list }) => {
    const now = vi.spyOn(Date, 'now');
    const start = Date.UTC(2026, 11, 14, 16, 0, 0);
    now.mockReturnValue(start);

    const snapshots: NavCounts[] = [];
    const probeList = vi
      .fn()
      .mockResolvedValueOnce({ items: [], total: 0, limit: 1, offset: 0 })
      .mockResolvedValue({ items: [], total: 71, limit: 1, offset: 0 });
    const listRows = vi.fn().mockResolvedValue({ items: [], limit: 50, offset: 0 });
    const apiClient = createMockApiClient({ [resource]: { list: probeList, listRows } });
    const onCounts = (c: NavCounts): void => {
      snapshots.push(c);
    };

    const { rerender } = renderWithProviders(
      <SidebarWithList list={null} onCounts={onCounts} />,
      { apiClient }
    );
    await waitFor(() => expect(snapshots[snapshots.length - 1][resource]).toBe(0));

    now.mockReturnValue(start + NAV_COUNT_RESYNC_MIN_AGE_MS + 60_000);
    rerender(<SidebarWithList list={list} onCounts={onCounts} />);

    await waitFor(() => expect(listRows).toHaveBeenCalled());
    await waitFor(() => expect(snapshots[snapshots.length - 1][resource]).toBe(71));
    expect(probeList).toHaveBeenCalledTimes(2);
    expect(probeList).toHaveBeenLastCalledWith(undefined, { limit: 1 });
  });

  it('does not refetch a probe that is younger than the resync floor', async () => {
    const snapshots: NavCounts[] = [];
    const ordersList = vi.fn().mockResolvedValue({ items: [], total: 3, limit: 1, offset: 0 });
    const listRows = vi.fn().mockResolvedValue({ items: [], limit: 50, offset: 0 });
    const apiClient = createMockApiClient({ orders: { list: ordersList, listRows } });
    const onCounts = (c: NavCounts): void => {
      snapshots.push(c);
    };

    const { rerender } = renderWithProviders(
      <SidebarWithList list={null} onCounts={onCounts} />,
      { apiClient }
    );
    await waitFor(() => expect(snapshots[snapshots.length - 1].orders).toBe(3));

    const onSettled = vi.fn();
    rerender(
      <SidebarWithList list={<OrdersListRead onSettled={onSettled} />} onCounts={onCounts} />
    );
    // Wait for the rows to SUCCEED: the subscriber only reacts to a success,
    // so asserting before it would pass with the floor removed.
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(ordersList).toHaveBeenCalledTimes(1);
  });

  it('does not refetch the probe when a filtered orders list loads', async () => {
    const now = vi.spyOn(Date, 'now');
    const start = Date.UTC(2026, 11, 14, 16, 0, 0);
    now.mockReturnValue(start);

    const snapshots: NavCounts[] = [];
    const ordersList = vi.fn().mockResolvedValue({ items: [], total: 120, limit: 1, offset: 0 });
    const listRows = vi.fn().mockResolvedValue({ items: [], limit: 50, offset: 0 });
    const apiClient = createMockApiClient({ orders: { list: ordersList, listRows } });
    const onCounts = (c: NavCounts): void => {
      snapshots.push(c);
    };
    const onSettled = vi.fn();

    const { rerender } = renderWithProviders(
      <SidebarWithList list={null} onCounts={onCounts} />,
      { apiClient }
    );
    await waitFor(() => expect(snapshots[snapshots.length - 1].orders).toBe(120));

    // A search cannot change the unfiltered total, so typing must not re-run it.
    now.mockReturnValue(start + NAV_COUNT_RESYNC_MIN_AGE_MS + 60_000);
    rerender(
      <SidebarWithList
        list={<OrdersListRead search="kowalski" onSettled={onSettled} />}
        onCounts={onCounts}
      />
    );

    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ordersList).toHaveBeenCalledTimes(1);
  });

  it('does not refetch the probe when a later page of the orders list loads', async () => {
    const now = vi.spyOn(Date, 'now');
    const start = Date.UTC(2026, 11, 14, 16, 0, 0);
    now.mockReturnValue(start);

    const snapshots: NavCounts[] = [];
    const ordersList = vi.fn().mockResolvedValue({ items: [], total: 120, limit: 1, offset: 0 });
    const listRows = vi.fn().mockResolvedValue({ items: [], limit: 50, offset: 50 });
    const apiClient = createMockApiClient({ orders: { list: ordersList, listRows } });
    const onCounts = (c: NavCounts): void => {
      snapshots.push(c);
    };
    const onSettled = vi.fn();

    const { rerender } = renderWithProviders(
      <SidebarWithList list={null} onCounts={onCounts} />,
      { apiClient }
    );
    await waitFor(() => expect(snapshots[snapshots.length - 1].orders).toBe(120));

    now.mockReturnValue(start + NAV_COUNT_RESYNC_MIN_AGE_MS + 60_000);
    rerender(
      <SidebarWithList
        list={<OrdersListRead offset={50} onSettled={onSettled} />}
        onCounts={onCounts}
      />
    );

    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(ordersList).toHaveBeenCalledTimes(1);
    expect(ordersList).toHaveBeenCalledWith(undefined, { limit: 1 });
  });

  it('does not refetch the probe when a detail page looks up a scoped orders list', async () => {
    const now = vi.spyOn(Date, 'now');
    const start = Date.UTC(2026, 11, 14, 16, 0, 0);
    now.mockReturnValue(start);

    const snapshots: NavCounts[] = [];
    const ordersList = vi.fn().mockResolvedValue({ items: [], total: 120, limit: 1, offset: 0 });
    const apiClient = createMockApiClient({ orders: { list: ordersList } });
    const onCounts = (c: NavCounts): void => {
      snapshots.push(c);
    };
    const onSettled = vi.fn();

    const { rerender } = renderWithProviders(
      <SidebarWithList list={null} onCounts={onCounts} />,
      { apiClient }
    );
    await waitFor(() => expect(snapshots[snapshots.length - 1].orders).toBe(120));

    now.mockReturnValue(start + NAV_COUNT_RESYNC_MIN_AGE_MS + 60_000);
    rerender(
      <SidebarWithList list={<CustomerOrdersLookup onSettled={onSettled} />} onCounts={onCounts} />
    );

    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(ordersList).toHaveBeenCalledTimes(2);
    expect(ordersList).toHaveBeenNthCalledWith(1, undefined, { limit: 1 });
    expect(ordersList).toHaveBeenNthCalledWith(2, CUSTOMER_ORDERS_FILTER, CUSTOMER_ORDERS_PAGE);
  });
});
