/**
 * OrdersListPage tests
 *
 * Covers the triage-queue redesign (#929): status segments backed by the
 * partitioning `/orders/status-summary` count endpoint, the `health` URL
 * filter, the single reconciled health badge (`deriveOrderHealth`) replacing
 * the per-destination list, customer + contents columns parsed from the
 * snapshot, the all-clear empty state, and the inline per-row Retry. Preserves
 * the canonical async states (loading / error / empty / data).
 */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  renderWithProviders,
  createMockApiClient,
  createAuthenticatedSessionAdapter,
} from '../../test/test-utils';
import { OrdersListPage } from './orders-list-page';
import { getMessages } from '../../shared/i18n';
import type {
  PaginatedOrders,
  OrderRecord,
  OrderHealthSummary,
  SalesDocumentView,
} from '../../features/orders/api/orders.types';
import type { Connection } from '../../features/connections';

/** The orders list's Order cell is a products-menu trigger named after the order. */
const orderRowName = (ref: string): string => `Products and order ID ${ref}`;
const findOrderRow = (ref: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: orderRowName(ref) });

/**
 * Lets the engine's first write of the default view to the address land. A click
 * made in the same tick as the first paint hits a node that re-render replaced.
 */
async function settleSavedViews(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

/** Base `SalesDocumentView` fixture (#2552) — override per scenario. */
function baseSalesDocumentView(over: Partial<SalesDocumentView> = {}): SalesDocumentView {
  return {
    orderId: 'ol_order_synced',
    documentKind: null,
    document: null,
    blockReason: null,
    unresolvedReason: null,
    blockDetail: null,
    otherRecords: [],
    matchedRule: null,
    ...over,
  };
}

// The Filters panel remembers being open per browser (#3507): every test in
// this file starts with it closed, whichever describe block it sits in.
beforeEach(() => {
  window.localStorage.removeItem('ol.orders-list.filters-open.v1');
});

const captureDemoEvent = vi.fn();
vi.mock('../../features/demo', () => ({
  captureDemoEvent: (...args: unknown[]): unknown => captureDemoEvent(...args),
}));

const sampleConnection: Connection = {
  id: 'conn_allegro_1',
  name: 'Allegro Store',
  platformType: 'allegro',
  status: 'active',
  config: {},
  credentialsBacked: false,
  enabledCapabilities: [],
  supportedCapabilities: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const syncedOrder: OrderRecord = {
  internalOrderId: 'ol_order_synced',
  customerId: 'ol_customer_xyz',
  sourceConnectionId: 'conn_allegro_1',
  sourceEventId: null,
  orderSnapshot: {
    orderNumber: 'ALG-882414',
    items: [{ id: 'i1', quantity: 1, price: 84.2, name: 'Filtr kubełkowy AquaPro' }],
    totals: { subtotal: 80, tax: 4.2, shipping: 0, total: 84.2, currency: 'EUR' },
    shippingAddress: {
      firstName: 'Anna',
      lastName: 'Kowalska',
      address1: 'ul. Testowa 1',
      city: 'Warszawa',
      postalCode: '00-001',
      country: 'PL',
    },
  },
  syncStatus: [
    {
      destinationConnectionId: 'conn_ps_1',
      status: 'synced',
      syncedAt: '2026-01-15T10:00:00.000Z',
      externalOrderId: '42',
      externalOrderNumber: null,
      error: null,
    },
  ],
  syncAttempts: [],
  recordStatus: 'ready',
  createdAt: '2026-01-15T10:00:00.000Z',
  updatedAt: '2026-01-15T10:00:00.000Z',
};

const failedOrder: OrderRecord = {
  ...syncedOrder,
  internalOrderId: 'ol_order_failed',
  orderSnapshot: { ...syncedOrder.orderSnapshot, orderNumber: 'ALG-FAIL' },
  syncStatus: [
    {
      destinationConnectionId: 'conn_ps_1',
      status: 'failed',
      syncedAt: null,
      externalOrderId: null,
      externalOrderNumber: null,
      error: 'Carrier not mapped in OMP',
    },
  ],
};

function paginated(items: OrderRecord[]): PaginatedOrders {
  return { items, total: items.length, limit: 20, offset: 0 };
}

/** Forces the mobile (cardView) breakpoint for the DataTable (#1620). */
function mockMobileViewport(): { restore: () => void } {
  const spy = vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: query.includes('max-width'),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList
  );
  return { restore: () => spy.mockRestore() };
}

/**
 * #4562 - the "Needs a look" row is gone; its filters are checks in the Filters
 * panel. Open the panel, then tick the check.
 */
async function pickPanelCheck(user: ReturnType<typeof userEvent.setup>, label: RegExp): Promise<void> {
  await user.click(await screen.findByTestId('orders-filter-toggle'));
  await user.click(await screen.findByRole('checkbox', { name: label }));
}

/** #4562 - the status cell is one word; its badges open in the status popover. */
async function openStatusDetails(user: ReturnType<typeof userEvent.setup>, row: HTMLElement): Promise<HTMLElement> {
  await user.click(within(row).getByRole('button', { name: /^Status: .*Show details$/ }));
  return screen.findByRole('dialog');
}

describe('OrdersListPage', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    captureDemoEvent.mockClear();
  });
  afterEach(cleanup);

  it('captures demo_orders_viewed once when the list loads (#1788)', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_orders_viewed', {});
    expect(captureDemoEvent).toHaveBeenCalledTimes(1);
  });

  it('should link to Payment kinds without reading every source\'s payments (#3775)', async () => {
    const getAllObservedPaymentMethods = vi.fn();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { getAllObservedPaymentMethods },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');

    expect(screen.getByRole('link', { name: 'Payment kinds' })).toHaveAttribute('href', '/orders/payments');
    expect(getAllObservedPaymentMethods).not.toHaveBeenCalled();
  });

  it('captures demo_order_opened when the order is opened from the products menu (#1788)', async () => {
    const user = userEvent.setup();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await user.click(await findOrderRow('ALG-882414'));
    await user.click(await screen.findByRole('menuitem', { name: 'Open order' }));

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_order_opened', {});
  });

  it('captures demo_orders_filtered with filter=sla_breaching when the overdue chip is clicked (#1788)', async () => {
    const user = userEvent.setup();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    await pickPanelCheck(user, /^Ship-by ≤ 24h/);

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_orders_filtered', {
      filter: 'sla_breaching',
      value: 'true',
    });
  });

  it('captures demo_orders_filtered with filter=health when a health segment is clicked (#1788)', async () => {
    // The health tabs belong to the pre-views list; the views build replaces them.
    vi.stubEnv('VITE_OL_ORDERS_SAVED_VIEWS_ENABLED', 'false');
    const user = userEvent.setup();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await screen.findByText('All orders');
    await user.click(screen.getByText('All orders'));

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_orders_filtered', {
      filter: 'health',
      value: 'all',
    });
  });

  it('should show loading state initially', () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockReturnValue(new Promise(() => {})) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('should reserve five stacked lines in the money-cluster skeleton column (#2555)', () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockReturnValue(new Promise(() => {})) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // The money column is the LAST one (select, order, customer, channel,
    // status, shipment, money) — total, payment badge, the sales-document
    // line, an optional tax-rate-conflict badge, and created: five facts at
    // the tallest, so the skeleton must reserve five bars or the real row
    // (with a conflicting-rate order) grows past it on load.
    // #4026 - the pinned arrow column is last, the money column just before it.
    const moneyCell = container.querySelector('tbody tr td:nth-last-child(2)');
    expect(moneyCell?.querySelectorAll('.data-table-skeleton__bar').length).toBe(5);
  });

  it('should reserve the extra mobile-card line for the multi-fact money column (#2555)', () => {
    const viewport = mockMobileViewport();
    try {
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockReturnValue(new Promise(() => {})) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      const card = container.querySelector('.data-table-skeleton__card');
      // Title + subtitle + one more (tallestColumn > 1) + the row action bar
      // (this page's rows carry an inline Retry) — never a bare two-line card
      // for a row whose real money cluster stacks up to five facts.
      expect(card?.querySelectorAll('.data-table-skeleton__bar').length).toBe(4);
    } finally {
      viewport.restore();
    }
  });

  it('should show error state when fetch fails', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockRejectedValue(new Error('Network error')) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Unable to load orders')).toBeInTheDocument();
    expect(screen.getByText(getMessages('errors').status.other)).toBeInTheDocument();
    expect(screen.queryByText(/Network error/)).not.toBeInTheDocument();
  });

  it('should show empty state with a Manage connections CTA when no orders exist and no filter is active', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    expect(await screen.findByText('No orders found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage connections' })).toHaveAttribute(
      'href',
      '/connections'
    );
  });

  it('should show the all-clear empty state when the needs-attention filter is empty', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([])) },
    });

    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      route: '/orders?health=needs_attention',
    });

    expect(await screen.findByText('All clear - nothing needs your attention')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View all orders' })).toBeInTheDocument();
  });

  describe('filtered empty state (#2148)', () => {
    // Every narrowing filter must say "nothing matched", never "nothing has ever
    // synced" — the latter is a statement about the whole dataset, and an
    // operator with thousands of orders reads it as an ingestion outage.
    const NARROWING_ROUTES: ReadonlyArray<readonly [string, string]> = [
      ['ship-by SLA chip', '/orders?due=breaching'],
      ['SLA state select', '/orders?slaState=overdue'],
      ['fulfillment select', '/orders?fulfillmentState=not-shipped'],
      ['source select', '/orders?sourceConnectionId=conn_1'],
      ['created-from date', '/orders?createdFrom=2026-01-01'],
      ['created-to date', '/orders?createdTo=2026-01-31'],
    ];

    it.each(NARROWING_ROUTES)(
      'should not claim nothing has synced when the %s yields no rows',
      async (_label, route) => {
        const mockApi = createMockApiClient({
          orders: { list: vi.fn().mockResolvedValue(paginated([])) },
        });

        renderWithProviders(<OrdersListPage />, { apiClient: mockApi, route });

        expect(await screen.findByText('No orders in this view')).toBeInTheDocument();
        expect(screen.queryByText(/No order records have been synced yet/i)).toBeNull();
        // The recovery affordance must clear the filter, not send the operator
        // to /connections to debug an ingestion problem that does not exist.
        expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Manage connections' })).toBeNull();
      }
    );

    it('should clear every filter in one write from the recovery button', async () => {
      const list = vi.fn().mockResolvedValue(paginated([]));
      const mockApi = createMockApiClient({ orders: { list } });

      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        // Several axes at once: `setSearchParams` builds from the current
        // render's params, so clearing them one call at a time would leave all
        // but the last applied.
        route:
          '/orders?due=breaching&slaState=overdue&fulfillmentState=not-shipped&sourceConnectionId=conn_1&createdFrom=2026-01-01&createdTo=2026-01-31',
      });

      const recover = await screen.findByRole('button', { name: 'Clear filters' });
      const before = list.mock.calls.length;
      await userEvent.setup().click(recover);

      await vi.waitFor(() => {
        expect(list.mock.calls.length).toBeGreaterThan(before);
      });

      const [filters, pagination] = list.mock.calls[list.mock.calls.length - 1];
      expect(filters.dueBefore).toBeUndefined();
      expect(filters.slaState).toBeUndefined();
      expect(filters.fulfillmentState).toBeUndefined();
      expect(filters.sourceConnectionId).toBeUndefined();
      expect(filters.createdFrom).toBeUndefined();
      expect(filters.createdTo).toBeUndefined();
      expect(pagination).toMatchObject({ offset: 0 });
    });

    it('should show the error state, never the filtered empty state, when a narrowed query rejects', async () => {
      // The `isLoading -> error -> empty` ternary order means a rejected query
      // never reaches any empty-state arm today — but that ordering is a plausible
      // future edit, so pin it rather than relying on it holding by accident.
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockRejectedValue(new Error('Network error')) },
      });

      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        route: '/orders?slaState=overdue',
      });

      expect(await screen.findByText('Unable to load orders')).toBeInTheDocument();
      expect(screen.queryByText('No orders in this view')).toBeNull();
    });

    it('should keep sort and direction — they narrow nothing', async () => {
      const list = vi.fn().mockResolvedValue(paginated([]));
      const mockApi = createMockApiClient({ orders: { list } });

      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        route: '/orders?due=breaching&sort=createdAt&dir=asc',
      });

      const recover = await screen.findByRole('button', { name: 'Clear filters' });
      const before = list.mock.calls.length;
      await userEvent.setup().click(recover);

      await vi.waitFor(() => {
        expect(list.mock.calls.length).toBeGreaterThan(before);
      });

      // "Clear filters" restores membership, not presentation — resetting the
      // operator's chosen column sort would be a second, unasked-for change.
      const [filters] = list.mock.calls[list.mock.calls.length - 1];
      expect(filters).toMatchObject({ sort: 'createdAt', dir: 'asc' });
    });

    it('should still say nothing has synced when no filter is applied', async () => {
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([])) },
      });

      renderWithProviders(<OrdersListPage />, { apiClient: mockApi, route: '/orders' });

      expect(await screen.findByText('No orders found')).toBeInTheDocument();
      expect(screen.getByText(/No order records have been synced yet/i)).toBeInTheDocument();
    });
  });

  it('should render status segments with counts from the summary endpoint (#929)', async () => {
    // The health tabs belong to the pre-views list; the views build replaces them.
    vi.stubEnv('VITE_OL_ORDERS_SAVED_VIEWS_ENABLED', 'false');
    const statusSummary = vi.fn().mockResolvedValue({
      total: 11,
      sourceDeleted: 0,
      needsAttention: 1,
      awaitingMapping: 0,
      awaitingDispatch: 9,
      synced: 1,
    } satisfies OrderHealthSummary);
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])), statusSummary },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // #4026 - the health tiles became tabs: same partition, same counts.
    expect(await screen.findByRole('tab', { name: /All orders/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Needs attention/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Awaiting mapping/ })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.getByRole('tab', { name: /All orders/ })).toHaveTextContent('11');
      expect(screen.getByRole('tab', { name: /Awaiting dispatch/ })).toHaveTextContent('9');
    });
  });

  it('should filter the list by health when a status segment is clicked (#929)', async () => {
    // The health tabs belong to the pre-views list; the views build replaces them.
    vi.stubEnv('VITE_OL_ORDERS_SAVED_VIEWS_ENABLED', 'false');
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({
      orders: { list },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    await user.click(screen.getByRole('tab', { name: /Needs attention/ }));

    await vi.waitFor(() => {
      const calledWithHealth = list.mock.calls.some(
        ([filters]) => (filters as { health?: string } | undefined)?.health === 'needs_attention'
      );
      expect(calledWithHealth).toBe(true);
    });
  });

  it('should set ?attention=true, clear the offset and pass the filter when the chip is clicked (#2356)', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({
      orders: {
        list,
        // The chip mounts on `filterActive || count`; the summary supplies the
        // count so it is reachable from an unfiltered URL.
        statusSummary: vi.fn().mockResolvedValue({
          total: 1,
          sourceDeleted: 0,
          awaitingMapping: 0,
          needsAttention: 0,
          synced: 1,
          awaitingDispatch: 0,
          omsAttention: 2,
        }),
      },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      // A non-zero offset, so the reset is observable rather than assumed.
      route: '/orders?offset=25',
    });

    await findOrderRow('ALG-882414');
    await pickPanelCheck(user, /^OpenLinker stopped/);

    await vi.waitFor(() => {
      const calledWithAttention = list.mock.calls.some(
        ([filters, pagination]) =>
          (filters as { attention?: boolean } | undefined)?.attention === true &&
          (pagination as { offset?: number } | undefined)?.offset === 0
      );
      expect(calledWithAttention).toBe(true);
    });
  });

  it('should headline a failed sync in one word and keep the full reason in the details, said once (#929/#4562)', async () => {
    const user = userEvent.setup();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([failedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-FAIL');
    const row = container.querySelector('.data-table__row') as HTMLElement;
    expect(within(row).getByText('Sync failed')).toBeInTheDocument();
    expect(within(row).queryByText('Carrier not mapped in OMP')).toBeNull();

    const details = await openStatusDetails(user, row);
    expect(within(details).getByText('Carrier not mapped in OMP')).toBeInTheDocument();
    // The headline word is not repeated as a badge in the details.
    expect(within(details).queryByText('Sync failed')).toBeNull();
  });

  it('should render Awaiting dispatch for an order with an empty syncStatus (#929)', async () => {
    const dispatchOrder: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_dispatch',
      orderSnapshot: { ...syncedOrder.orderSnapshot, orderNumber: 'ALG-DISPATCH' },
      syncStatus: [],
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([dispatchOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-DISPATCH');
    const row = container.querySelector('.data-table__row') as HTMLElement;
    expect(within(row).getByText('Awaiting dispatch')).toBeInTheDocument();
  });

  it('should render customer columns parsed from the snapshot (#929)', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;
    expect(within(row).getByText('Anna Kowalska')).toBeInTheDocument();
    expect(within(row).getByText('Warszawa')).toBeInTheDocument();
  });

  it('should open the order peek with the items when the row is clicked (#4026)', async () => {
    const user = userEvent.setup();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    expect(screen.queryByRole('dialog')).toBeNull();

    const row = container.querySelector('.data-table__row') as HTMLElement;
    await user.click(row);

    // The peek replaced the inline expanded row; it lists the items.
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: /Items/ })).toHaveTextContent('1');
    expect(within(dialog).getByText('1 of 1')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await vi.waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
  });

  it('should not expand the row when the select checkbox is clicked (#1620)', async () => {
    const user = userEvent.setup();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    // #3507 U5 — row selection needs `orders:write`; the default test session is anonymous.
    const { container } = renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await findOrderRow('ALG-882414');
    const checkbox = await screen.findByRole('checkbox', { name: 'Select ol_order_synced' });
    await user.click(checkbox);

    expect(container.querySelector('.data-table__detail-row')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(checkbox).toBeChecked();
  });

  it('should expose a working select checkbox and full field detail in the mobile card view (#1620)', async () => {
    const viewport = mockMobileViewport();
    try {
      const user = userEvent.setup();
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        sessionAdapter: createAuthenticatedSessionAdapter(),
      });

      await screen.findAllByRole('button', { name: orderRowName('ALG-882414') });
      expect(container.querySelector('table')).toBeNull();

      const card = container.querySelector('.data-table__card') as HTMLElement;
      expect(card).not.toBeNull();

      const checkbox = within(card).getByRole('checkbox', { name: 'Select ol_order_synced' });
      await user.click(checkbox);
      expect(checkbox).toBeChecked();

      // #4026 - a card opens the same peek as a desktop row, with the full detail.
      // Re-query: selecting the row re-rendered the card.
      fireEvent.click(container.querySelector('.data-table__card') as HTMLElement);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('heading', { name: /Items/ })).toHaveTextContent('1');
    } finally {
      viewport.restore();
    }
  });

  it('should render the source channel as a connection chip linking to the source connection', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const chip = container.querySelector('.connection-chip[data-channel="allegro"]');
    // #4232: the face leads with the name the operator chose and the
    // integration slides out of the chip on hover or focus.
    expect(chip?.querySelector('.connection-chip__face')?.textContent).toBe(sampleConnection.name);
    expect(chip?.querySelector('.connection-chip__reveal')?.textContent).toBe('Allegro');
    // #3670: the chip IS the link to the source connection, never a pill
    // beside a separate name link.
    expect(chip).toHaveAttribute('href', `/connections/${sampleConnection.id}`);
  });

  it.each([
    ['erli', 'Erli'],
    ['woocommerce', 'WooCommerce'],
  ])(
    'should resolve the %s channel chip label from the plugin registry, not a local map',
    async (platformType, expectedLabel) => {
      // The deleted `CHANNEL_LABELS` map (#2088) covered only allegro /
      // prestashop / amazon / shopify, so these two rendered raw and lowercase
      // here while rendering correctly two pages over. The test above passes on
      // either implementation because `allegro` was in that map — these two are
      // what actually pin the registry as the single source of the label.
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
        connections: {
          list: vi.fn().mockResolvedValue([{ ...sampleConnection, platformType }]),
        },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const pill = container.querySelector(`.connection-chip[data-channel="${platformType}"] .connection-chip__reveal`);
      expect(pill?.textContent).toBe(expectedLabel);
    }
  );

  it('should fall back to a SHORTENED internalOrderId when the snapshot has no orderNumber (#2091)', async () => {
    const orderWithoutNumber: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_no_number',
      orderSnapshot: {},
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([orderWithoutNumber])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // Pre-#2091 this printed the id verbatim. `shortenId` keeps the `ol_order_`
    // prefix (which tells an operator WHAT the id names) and elides the middle
    // of the random part, so it reads as a reference rather than as noise.
    expect(await screen.findByText('ol_order_no_n…er')).toBeInTheDocument();
    expect(screen.queryByText('ol_order_no_number')).not.toBeInTheDocument();
  });

  it('should call retryDestination with the failed destination when Retry in the status details is clicked (#929/#4562)', async () => {
    const user = userEvent.setup();
    const retryDestination = vi.fn().mockResolvedValue({
      internalOrderId: 'ol_order_failed',
      destinationConnectionId: 'conn_ps_1',
      jobId: 'job_1',
      jobType: 'marketplace.order.sync',
    });
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([failedOrder])), retryDestination },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await findOrderRow('ALG-FAIL');
    const row = document.querySelector('.data-table__row') as HTMLElement;
    // No Retry under the order number any more.
    expect(within(row).queryByRole('button', { name: 'Retry' })).toBeNull();
    const details = await openStatusDetails(user, row);
    expect(within(details).getByText(/Sends the order to the shop again/)).toBeInTheDocument();
    await user.click(within(details).getByRole('button', { name: 'Retry' }));

    await vi.waitFor(() => {
      expect(retryDestination).toHaveBeenCalledWith('ol_order_failed', 'conn_ps_1');
    });
  });

  it('should never report a successful sync: no eyebrow time, no Synced badge (#4562)', async () => {
    const user = userEvent.setup();
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    expect(screen.queryByText(/^Synced \d{1,2}:\d{2}/)).toBeNull();
    const row = document.querySelector('.data-table__row') as HTMLElement;
    expect(within(row).getByText('In progress')).toBeInTheDocument();
    const details = await openStatusDetails(user, row);
    expect(within(details).queryByText('Synced')).toBeNull();
  });

  it('should default the list query to placed date, newest first (#4562)', async () => {
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ sort: 'placedAt', dir: 'desc' }),
      expect.anything()
    );
  });

  it('should warn about an overdue order only, with the hours it is late (#4562)', async () => {
    const onTime: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_sla',
      orderSnapshot: { ...syncedOrder.orderSnapshot, orderNumber: 'ALG-SLA' },
      dispatchByAt: '2030-01-01T00:00:00.000Z',
      slaState: 'on_track',
    };
    const late: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_late',
      orderSnapshot: { ...syncedOrder.orderSnapshot, orderNumber: 'ALG-LATE' },
      dispatchByAt: new Date(Date.now() - 14 * 3_600_000).toISOString(),
      slaState: 'overdue',
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([onTime, late])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-SLA');
    const [onTimeRow, lateRow] = Array.from(container.querySelectorAll<HTMLElement>('.data-table__row'));
    expect(within(onTimeRow).queryByText(/left$/)).toBeNull();
    expect(within(lateRow).getByText('Late by 14 h')).toBeInTheDocument();
  });

  it('should follow the desktop rules on the mobile card: one status word, overdue warning only, no Synced (#4562)', async () => {
    const viewport = mockMobileViewport();
    try {
      const onTime: OrderRecord = {
        ...syncedOrder,
        internalOrderId: 'ol_order_sla',
        orderSnapshot: { ...syncedOrder.orderSnapshot, orderNumber: 'ALG-SLA' },
        dispatchByAt: '2030-01-01T00:00:00.000Z',
        slaState: 'on_track',
      };
      const late: OrderRecord = {
        ...syncedOrder,
        internalOrderId: 'ol_order_late',
        orderSnapshot: { ...syncedOrder.orderSnapshot, orderNumber: 'ALG-LATE' },
        dispatchByAt: new Date(Date.now() - 14 * 3_600_000).toISOString(),
        slaState: 'overdue',
      };
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([onTime, late])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await screen.findAllByRole('button', { name: orderRowName('ALG-SLA') });
      const [onTimeCard, lateCard] = Array.from(container.querySelectorAll<HTMLElement>('.data-table__card'));
      expect(within(onTimeCard).queryByText(/left$/)).toBeNull();
      expect(within(onTimeCard).queryByText('Synced')).toBeNull();
      expect(within(onTimeCard).getAllByRole('button', { name: /^Status: .*Show details$/ })).toHaveLength(1);
      expect(within(lateCard).getByText('Late by 14 h')).toBeInTheDocument();
    } finally {
      viewport.restore();
    }
  });

  it('should set the dueBefore filter when the breaching/overdue chip is clicked (#927)', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    await pickPanelCheck(user, /^Ship-by ≤ 24h/);

    await vi.waitFor(() => {
      const calledWithDue = list.mock.calls.some(
        ([filters]) =>
          typeof (filters as { dueBefore?: string } | undefined)?.dueBefore === 'string'
      );
      expect(calledWithDue).toBe(true);
    });
  });

  it('should filter the list by source connection when the source select changes (#939)', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({
      orders: { list },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    await user.click(screen.getByTestId('orders-filter-toggle'));
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Source' }),
      'conn_allegro_1',
    );

    await vi.waitFor(() => {
      const called = list.mock.calls.some(
        ([filters]) =>
          (filters as { sourceConnectionId?: string } | undefined)?.sourceConnectionId ===
          'conn_allegro_1'
      );
      expect(called).toBe(true);
    });
  });

  it('should server-sort by a column (with its default direction) when its header is clicked (#944)', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({
      orders: { list },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    // Total's first-click default direction is descending (biggest first).
    // The sort button's accessible name now carries its sorted state (#1713).
    await settleSavedViews();
    await user.click(await screen.findByRole('button', { name: /^Total,/ }));

    await vi.waitFor(() => {
      const called = list.mock.calls.some(([filters]) => {
        const f = filters as { sort?: string; dir?: string } | undefined;
        return f?.sort === 'total' && f?.dir === 'desc';
      });
      expect(called).toBe(true);
    });
  });

  it('should not offer a Payment header sort now the total carries the payment state', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    await settleSavedViews();
    // The payment part is hidden by default; its sort stays in Columns & sort.
    expect(screen.queryByRole('button', { name: /^Payment/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Total/ })).toBeInTheDocument();
  });

  it('should flip direction when the already-active sort header is re-clicked (#944)', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({
      orders: { list },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    // Start on Total descending; re-clicking the active header flips to asc.
    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      route: '/orders?sort=total&dir=desc',
    });

    await findOrderRow('ALG-882414');
    await settleSavedViews();
    await user.click(await screen.findByRole('button', { name: /^Total,/ }));

    await vi.waitFor(() => {
      const called = list.mock.calls.some(([filters]) => {
        const f = filters as { sort?: string; dir?: string } | undefined;
        return f?.sort === 'total' && f?.dir === 'asc';
      });
      expect(called).toBe(true);
    });
  });

  it('should keep one place to sort and no result count in the toolbar (#4562)', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    expect(screen.queryByRole('button', { name: 'Sort orders' })).toBeNull();
    expect(screen.queryByText(/^\d+ results?$/)).toBeNull();
  });

  it('should widen the created-from date to a start-of-day ISO instant (#939)', async () => {
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    fireEvent.click(screen.getByTestId('orders-filter-toggle'));
    fireEvent.change(screen.getByLabelText('Created from'), { target: { value: '2026-05-01' } });

    await vi.waitFor(() => {
      const called = list.mock.calls.some(
        ([filters]) =>
          (filters as { createdFrom?: string } | undefined)?.createdFrom ===
          '2026-05-01T00:00:00.000Z'
      );
      expect(called).toBe(true);
    });
  });

  // Still shortened after #2091, deliberately: the shortening lives in
  // `orderRefLabels` (OrderIdentityCell's recorded deviation 4), which the
  // products menu shares.
  // Allegro's `orderNumber` IS its 36-character `checkoutFormId`, so rendering a
  // long number verbatim — which #2091's issue text asked for — would print a
  // UUID on every Allegro row and widen the frozen Order column. The full value
  // stays reachable as the link's `title` and in the Copy button's name.
  it('should shorten a UUID-shaped order number so it reads as a reference (#939/#2091)', async () => {
    const uuidOrder: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_uuid',
      orderSnapshot: {
        ...syncedOrder.orderSnapshot,
        orderNumber: '186d7a20-5b82-11f1-979b-098d4666d4ec',
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([uuidOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // The number lives in the products menu now.
    await userEvent.setup().click(await findOrderRow('186d7a20…66d4ec'));
    const link = await screen.findByText('186d7a20…66d4ec');
    expect(screen.queryByText('186d7a20-5b82-11f1-979b-098d4666d4ec')).not.toBeInTheDocument();
    // The full number is not lost — it is the link's tooltip (sighted hover) and
    // it names the Copy button (screen reader).
    expect(link).toHaveAttribute('title', '186d7a20-5b82-11f1-979b-098d4666d4ec');
    expect(
      screen.getByRole('button', {
        name: 'Copy internal order ID for order 186d7a20-5b82-11f1-979b-098d4666d4ec',
      })
    ).toBeInTheDocument();
  });

  it('should fall back to the buyer email in the customer cell when the address has no name (#939)', async () => {
    const noNameOrder: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_noname',
      orderSnapshot: {
        orderNumber: 'ALG-NONAME',
        customerEmail: 'buyer@allegromail.pl',
        items: [{ id: 'i1', quantity: 1, price: 10, name: 'Thing' }],
        // shippingAddress has geography but no first/last name (locker/guest order)
        shippingAddress: {
          company: null,
          address1: 'Locker POZ08A',
          city: 'Poznań',
          postalCode: '60-001',
          country: 'PL',
        },
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([noNameOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-NONAME');
    const row = container.querySelector('.data-table__row') as HTMLElement;
    expect(within(row).getByText('buyer@allegromail.pl')).toBeInTheDocument();
  });

  it('should preview the single item name in the collapsed row (#1646)', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;
    expect(within(row).getByText('Filtr kubełkowy AquaPro')).toBeInTheDocument();
    // Collapsed — the full "N item(s)" detail summary isn't rendered yet.
    expect(container.querySelector('.data-table__detail-row')).toBeNull();
  });

  describe('demo read-only viewer (#1667)', () => {
    const viewerSession = createAuthenticatedSessionAdapter({
      id: 'u2',
      username: 'viewer',
      email: null,
      role: 'viewer',
      permissions: ['orders:read'],
    });

    it('renders the status-details Retry visible but disabled with a read-only tooltip for a demo viewer', async () => {
      const user = userEvent.setup();
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([failedOrder])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
        system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
      });

      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        sessionAdapter: viewerSession,
      });

      await findOrderRow('ALG-FAIL');
      const details = await openStatusDetails(user, document.querySelector('.data-table__row') as HTMLElement);
      await vi.waitFor(() => {
        expect(within(details).getByRole('button', { name: 'Retry' })).toBeDisabled();
      });
    });

    it('renders the mobile card Retry, inside the status details, visible but disabled for a demo viewer', async () => {
      const viewport = mockMobileViewport();
      try {
        const user = userEvent.setup();
        const mockApi = createMockApiClient({
          orders: { list: vi.fn().mockResolvedValue(paginated([failedOrder])) },
          connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
          system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
        });

        renderWithProviders(<OrdersListPage />, {
          apiClient: mockApi,
          sessionAdapter: viewerSession,
        });

        await screen.findAllByRole('button', { name: orderRowName('ALG-FAIL') });
        const card = document.querySelector('.data-table__card') as HTMLElement;
        expect(within(card).queryByRole('button', { name: 'Retry' })).toBeNull();
        const details = await openStatusDetails(user, card);
        await vi.waitFor(() => {
          expect(within(details).getByRole('button', { name: 'Retry' })).toBeDisabled();
        });
      } finally {
        viewport.restore();
      }
    });

    it('keeps the existing hide-when-missing behaviour for an unauthorized non-demo viewer', async () => {
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([failedOrder])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        sessionAdapter: viewerSession,
      });

      await findOrderRow('ALG-FAIL');
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    });
  });

  it('should preview the first item name plus a "+N more" suffix for multi-item orders (#1646)', async () => {
    const multiItemOrder: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_multi',
      orderSnapshot: {
        ...syncedOrder.orderSnapshot,
        items: [
          { id: 'i1', quantity: 1, price: 40, name: 'Filtr kubełkowy AquaPro' },
          { id: 'i2', quantity: 2, price: 22.1, name: 'Wkład węglowy' },
          { id: 'i3', quantity: 1, price: 22.1, name: 'Uszczelka' },
        ],
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([multiItemOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;
    // The first product leads the row; the rest are counted as a sentence.
    expect(within(row).getByText('Filtr kubełkowy AquaPro')).toBeInTheDocument();
    expect(within(row).getByText('and 2 other products')).toBeInTheDocument();
  });

  it('should not render an items preview line when the snapshot has no named items (#1646)', async () => {
    const noItemsOrder: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_noitems',
      orderSnapshot: { ...syncedOrder.orderSnapshot, items: [] },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([noItemsOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;
    expect(within(row).queryByText(/more$/)).not.toBeInTheDocument();
  });

  it('should offer "Issue invoice" (via the popover) and "Generate label" for an order with neither yet (#1713/#2552)', async () => {
    // Explicit not-shipped order (the Generate-label gate needs it explicit,
    // never undefined — #1713) with no invoice, plus an invoicing-capable
    // connection so the popover offers the action rather than nothing.
    const notShippedOrder: OrderRecord = {
      ...syncedOrder,
      fulfillmentState: 'not-shipped',
      // Live OL carrier route so the Generate-label CTA is offered (#1799).
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'conn-inpost',
        processorAvailable: true,
      },
      salesDocument: baseSalesDocumentView({ documentKind: 'invoice' }),
    };
    const invoicingConnection: Connection = {
      ...sampleConnection,
      id: 'conn_invoicing_1',
      name: 'KSeF',
      enabledCapabilities: ['Invoicing'],
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([notShippedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;

    await userEvent.setup().click(within(row).getByRole('button', { name: /invoice: not issued/i }));
    const invoiceCta = screen.getByRole('link', { name: /issue invoice/i });
    expect(invoiceCta).toHaveAttribute('href', '/orders/ol_order_synced#invoicing');
    const labelCta = within(row).getByRole('link', { name: /generate label/i });
    expect(labelCta).toHaveAttribute('href', '/orders/ol_order_synced#shipment');
  });

  it('should withhold the issuing action when no connection can issue any sales document (#1713/#2552)', async () => {
    const notShippedOrder: OrderRecord = {
      ...syncedOrder,
      fulfillmentState: 'not-shipped',
      // Live OL carrier route so the Generate-label CTA is offered (#1799).
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'conn-inpost',
        processorAvailable: true,
      },
      salesDocument: baseSalesDocumentView({ documentKind: 'invoice' }),
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([notShippedOrder])) },
      // sampleConnection has no Invoicing/Fiscalization capability.
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;

    await userEvent.setup().click(within(row).getByRole('button', { name: /invoice: not issued/i }));
    expect(screen.queryByRole('link', { name: /issue invoice/i })).not.toBeInTheDocument();
    // Generate label is still offered — it isn't invoicing-gated.
    expect(within(row).getByRole('link', { name: /generate label/i })).toBeInTheDocument();
  });

  describe('sales-document block badge + filter (#2100)', () => {
    const invoicingConnection: Connection = {
      ...sampleConnection,
      id: 'conn_invoicing_1',
      name: 'KSeF',
      enabledCapabilities: ['Invoicing'],
    };

    function blockedOrder(overrides: Partial<OrderRecord>): OrderRecord {
      return { ...syncedOrder, fulfillmentState: 'not-shipped', ...overrides };
    }

    it('should replace the "Issue invoice" action with the block word', async () => {
      const mockApi = createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue(
            paginated([
              blockedOrder({
                salesDocument: baseSalesDocumentView({
                  documentKind: 'invoice',
                  blockReason: 'unresolved-routing',
                  unresolvedReason: 'ambiguous-connection-no-primary',
                }),
              }),
            ])
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;

      expect(within(row).getByText('Two setups apply')).toBeInTheDocument();
      // The CTA must be GONE: an order OpenLinker already refused is not an order
      // waiting for a click, and offering it alongside made every cause look
      // identical.
      expect(within(row).queryByRole('link', { name: /issue invoice/i })).not.toBeInTheDocument();
    });

    /**
     * Once a document RECORD exists, the row's single word is resolved from the
     * document's own axes, never from the persisted block reason (#2552,
     * ADR-065) — a stale routing reason must not out-rank a terminal fact the
     * provider already reported. This differs from the pre-#2552
     * `OrderInvoicingCell`, which rendered the invoice pill and the block badge
     * as two independent parts; the new cell renders exactly one word for the
     * most actionable fact.
     */
    it('should resolve the word from the terminal invoice failure, not a stale block reason', async () => {
      const mockApi = createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue(
            paginated([
              blockedOrder({
                salesDocument: baseSalesDocumentView({
                  documentKind: 'invoice',
                  blockReason: 'unresolved-routing',
                  unresolvedReason: 'ambiguous-connection-no-primary',
                  document: {
                    kind: 'invoice',
                    documentType: 'vat',
                    status: 'failed',
                    failureMode: 'rejected',
                    failureCode: null,
                    failureReason: 'refused',
                    regulatoryStatus: 'not-applicable',
                    clearanceReference: null,
                    identity: {
                      recordId: 'rec-1',
                      connectionId: 'conn_invoicing_1',
                      providerType: 'ksef',
                      documentNumber: null,
                      createdAt: '2026-01-15T10:00:00.000Z',
                      completedAt: null,
                      inFlightUntil: null,
                    },
                  },
                }),
              }),
            ])
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;

      expect(within(row).getByText('Failed')).toBeInTheDocument();
      expect(within(row).queryByText('Two setups apply')).not.toBeInTheDocument();
      // A record exists, so the next step is Retry in the panel, not a fresh issue.
      expect(within(row).queryByRole('link', { name: /issue invoice/i })).not.toBeInTheDocument();
    });

    it('should render the same word on the mobile card path too', async () => {
      const mockApi = createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue(
            paginated([
              blockedOrder({
                salesDocument: baseSalesDocumentView({
                  documentKind: 'invoice',
                  document: {
                    kind: 'invoice',
                    documentType: 'vat',
                    status: 'failed',
                    failureMode: 'rejected',
                    failureCode: null,
                    failureReason: 'refused',
                    regulatoryStatus: 'not-applicable',
                    clearanceReference: null,
                    identity: {
                      recordId: 'rec-1',
                      connectionId: 'conn_invoicing_1',
                      providerType: 'ksef',
                      documentNumber: null,
                      createdAt: '2026-01-15T10:00:00.000Z',
                      completedAt: null,
                      inFlightUntil: null,
                    },
                  },
                }),
              }),
            ])
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
      });

      // The card view was the SECOND hand-written copy of the ternary, so it
      // needs its own assertion at the mobile breakpoint.
      const viewport = mockMobileViewport();
      try {
        const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

        await findOrderRow('ALG-882414');
        const card = container.querySelector('.orders-card-summary') as HTMLElement;

        expect(within(card).getByText('Failed')).toBeInTheDocument();
      } finally {
        viewport.restore();
      }
    });

    it('should keep the "Issue invoice" action reachable alongside issue-on-request', async () => {
      const mockApi = createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue(
            paginated([
              blockedOrder({
                salesDocument: baseSalesDocumentView({
                  documentKind: 'invoice',
                  blockReason: 'trigger-model-manual',
                }),
              }),
            ])
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;

      // "Two setups apply" beside an issued invoice is worse than no pill at all — and
      // the backend gate refuses to persist a block here in the first place.
      expect(within(row).queryByText('Two setups apply')).not.toBeInTheDocument();

      expect(within(row).getByText('Issued on request')).toBeInTheDocument();
      // Issuing by hand IS the configured workflow here, so the action stays
      // reachable — one click away in the popover.
      await userEvent.setup().click(within(row).getByRole('button', { name: /invoice: issued on request/i }));
      expect(screen.getByRole('link', { name: /issue invoice/i })).toBeInTheDocument();
    });

    it('should render "Issued", never a stale block word, once the order carries an invoice', async () => {
      const mockApi = createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue(
            paginated([
              blockedOrder({
                salesDocument: baseSalesDocumentView({
                  documentKind: 'invoice',
                  // A stale reason from before the document existed — the row
                  // must ignore it once a record is present (#2552).
                  blockReason: 'unresolved-routing',
                  unresolvedReason: 'ambiguous-connection-no-primary',
                  document: {
                    kind: 'invoice',
                    documentType: 'vat',
                    status: 'issued',
                    failureMode: null,
                    failureCode: null,
                    failureReason: null,
                    regulatoryStatus: 'not-applicable',
                    clearanceReference: null,
                    identity: {
                      recordId: 'rec-1',
                      connectionId: 'conn_invoicing_1',
                      providerType: 'ksef',
                      documentNumber: 'FV/1/2026',
                      createdAt: '2026-01-15T10:00:00.000Z',
                      completedAt: '2026-01-15T10:05:00.000Z',
                      inFlightUntil: null,
                    },
                  },
                }),
              }),
            ])
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;

      expect(within(row).queryByText('Two setups apply')).not.toBeInTheDocument();
      expect(within(row).getByText('Issued')).toBeInTheDocument();
    });

    it('should offer a counted filter chip and pass the filter to the API', async () => {
      const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
      const statusSummary = vi.fn().mockResolvedValue({
        total: 3,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 3,
        awaitingDispatch: 0,
        salesDocumentBlocked: 2,
      });
      const mockApi = createMockApiClient({ orders: { list, statusSummary } });

      renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      const user = userEvent.setup();
      await user.click(await screen.findByTestId('orders-filter-toggle'));
      const chip = await screen.findByRole('checkbox', { name: /^Sales documents blocked/ });
      await vi.waitFor(() => expect(chip.closest('label')).toHaveTextContent('2'));

      const before = list.mock.calls.length;
      await user.click(chip);

      await vi.waitFor(() => {
        expect(list.mock.calls.length).toBeGreaterThan(before);
      });
      const [filters] = list.mock.calls[list.mock.calls.length - 1];
      expect(filters).toMatchObject({ salesDocumentBlocked: true });
    });

    it('should render neither figure when the summary reports zero of each (#2554)', async () => {
      const mockApi = createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue(paginated([syncedOrder])),
          statusSummary: vi.fn().mockResolvedValue({
            total: 1,
            sourceDeleted: 0,
            awaitingMapping: 0,
            needsAttention: 0,
            synced: 1,
            awaitingDispatch: 0,
            salesDocumentBlocked: 0,
            salesDocumentIssuedOnRequest: 0,
          }),
        },
      });

      renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      expect(screen.queryByRole('button', { name: /sales docs blocked/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/issued on request/i)).not.toBeInTheDocument();
    });

    it('should state the cause inside the popover, reachable by keyboard (#2553)', async () => {
      const mockApi = createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue(
            paginated([
              blockedOrder({
                salesDocument: baseSalesDocumentView({
                  documentKind: 'invoice',
                  blockReason: 'unresolved-routing',
                  unresolvedReason: 'ambiguous-connection-no-primary',
                }),
              }),
            ])
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;

      // The row's word is the accessible name of the trigger button itself —
      // reachable by keyboard, unlike a bare `title`.
      const trigger = within(row).getByRole('button', { name: /invoice: two setups apply/i });
      await userEvent.setup().click(trigger);

      // The reason is the ONLY statement of why on this surface, and it now
      // lives inside the popover body, not a `title` attribute nobody without
      // a mouse could reach.
      expect(screen.getByText(/no rule chooses between them/i)).toBeInTheDocument();
    });

    it('should render the block word on the mobile card path too', async () => {
      const viewport = mockMobileViewport();
      try {
        const mockApi = createMockApiClient({
          orders: {
            list: vi.fn().mockResolvedValue(
              paginated([
                blockedOrder({
                  salesDocument: baseSalesDocumentView({
                    documentKind: 'invoice',
                    blockReason: 'trigger-model-batched',
                  }),
                }),
              ]),
            ),
          },
          connections: { list: vi.fn().mockResolvedValue([sampleConnection, invoicingConnection]) },
        });

        renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

        await findOrderRow('ALG-882414');
        // The card is a deliberate parallel render path — deleting its ~20
        // duplicated lines used to leave the suite green.
        expect(screen.getByText('Waiting for batch')).toBeInTheDocument();
      } finally {
        viewport.restore();
      }
    });

    it('should seed from the URL param and clear the filter when toggled off', async () => {
      const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
      const statusSummary = vi.fn().mockResolvedValue({
        total: 3,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 3,
        awaitingDispatch: 0,
        salesDocumentBlocked: 2,
      });
      const mockApi = createMockApiClient({ orders: { list, statusSummary } });

      // URL state owns this filter (§ State Management), so a shared/bookmarked
      // link must arrive already filtered.
      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        route: '/orders?invoicing=blocked&offset=20',
      });

      const user = userEvent.setup();
      await user.click(await screen.findByTestId('orders-filter-toggle'));
      const chip = await screen.findByRole('checkbox', { name: /^Sales documents blocked/ });
      expect(chip).toBeChecked();
      expect(list.mock.calls[0][0]).toMatchObject({ salesDocumentBlocked: true });

      const before = list.mock.calls.length;
      await user.click(chip);

      await vi.waitFor(() => {
        expect(list.mock.calls.length).toBeGreaterThan(before);
      });
      const [filters, pagination] = list.mock.calls[list.mock.calls.length - 1];
      // Toggled off means "no filter", never `false` — the UI offers no
      // hide-blocked-orders mode.
      expect(filters.salesDocumentBlocked).toBeUndefined();
      // And any filter change resets the page.
      expect(pagination).toMatchObject({ offset: 0 });
    });

    it('should keep the chip mounted while the filter is active even at zero', async () => {
      const statusSummary = vi.fn().mockResolvedValue({
        total: 0,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 0,
        awaitingDispatch: 0,
        salesDocumentBlocked: 0,
      });
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([])), statusSummary },
      });

      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        route: '/orders?invoicing=blocked',
      });

      // Gating the control on the count alone unmounted the ONLY control for this
      // param exactly when the remediation succeeded, stranding an applied filter.
      await userEvent.setup().click(await screen.findByTestId('orders-filter-toggle'));
      expect(await screen.findByRole('checkbox', { name: /^Sales documents blocked/ })).toBeChecked();
      await userEvent.setup().keyboard('{Escape}');
      // And the empty state must not claim nothing has ever synced.
      // `findByText` (not `getByText`): the chip is sync-derived from the URL
      // param alone and can mount before the orders query resolves, so a
      // synchronous assertion here raced the async empty-state render under
      // load (flaked when this file ran alongside its siblings, though not in
      // isolation) — this text depends on `query.data`, so it must be awaited.
      expect(await screen.findByText(/Nothing is blocked/i)).toBeInTheDocument();
      expect(screen.queryByText(/No order records have been synced yet/i)).toBeNull();
    });

    it('should clear BOTH filters from the empty-state recovery button', async () => {
      const list = vi.fn().mockResolvedValue(paginated([]));
      const statusSummary = vi.fn().mockResolvedValue({
        total: 0,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 0,
        awaitingDispatch: 0,
        salesDocumentBlocked: 0,
      });
      const mockApi = createMockApiClient({ orders: { list, statusSummary } });

      // `needs_attention` is tested FIRST, so an order set that is both unattended
      // and invoicing-blocked lands in the "All clear" arm — the one whose button
      // used to touch only `health`.
      renderWithProviders(<OrdersListPage />, {
        apiClient: mockApi,
        route: '/orders?health=needs_attention&invoicing=blocked',
      });

      const recover = await screen.findByRole('button', { name: 'View all orders' });
      const before = list.mock.calls.length;
      await userEvent.setup().click(recover);

      await vi.waitFor(() => {
        expect(list.mock.calls.length).toBeGreaterThan(before);
      });

      // Regression guard: `setSearchParams` is NOT a queued reducer, so two calls
      // in one handler both build from the current render's params and the second
      // supersedes the first. Clearing `health` and `invoicing` separately left
      // `invoicing=blocked` applied behind a button that says "View all orders".
      const [filters] = list.mock.calls[list.mock.calls.length - 1];
      expect(filters.salesDocumentBlocked).toBeUndefined();
      expect(filters.health).toBeUndefined();
    });

    it('should hide the chip when nothing is blocked', async () => {
      const statusSummary = vi.fn().mockResolvedValue({
        total: 1,
        sourceDeleted: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 1,
        awaitingDispatch: 0,
        salesDocumentBlocked: 0,
      });
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])), statusSummary },
      });

      renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      // An install that never hits this state gets no extra control.
      expect(screen.queryByRole('button', { name: /sales docs blocked/i })).not.toBeInTheDocument();
    });
  });

  it('should NOT offer "Generate label" for a not-shipped shop-fulfilled order with no OL carrier route (#1799)', async () => {
    const shopFulfilled: OrderRecord = {
      ...syncedOrder,
      fulfillmentState: 'not-shipped',
      // omp_fulfilled default → no OpenLinker label to generate.
      deliveryResolution: {
        source: 'default',
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        processorAvailable: true,
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([shopFulfilled])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;

    expect(within(row).queryByRole('link', { name: /generate label/i })).not.toBeInTheDocument();
  });

  describe('an order OpenLinker handles itself (#3482)', () => {
    it('should offer counted Waiting-in-OpenLinker and On-pack-bench checks in the Filters panel', async () => {
      {
        const mockApi = createMockApiClient({
          orders: {
            list: vi.fn().mockResolvedValue(paginated([syncedOrder])),
            statusSummary: vi.fn().mockResolvedValue({
              total: 20,
              sourceDeleted: 0,
              awaitingMapping: 0,
              needsAttention: 0,
              synced: 6,
              awaitingDispatch: 14,
              waitingInOpenLinker: 3,
              waitingInOpenLinkerOldestAt: '2026-10-23T07:00:00Z',
              onPackBench: 14,
            }),
          },
        });

        renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

        const user = userEvent.setup();
        await user.click(await screen.findByTestId('orders-filter-toggle'));
        const waiting = await screen.findByRole('checkbox', { name: /^Waiting in OpenLinker/ });
        await vi.waitFor(() => expect(waiting.closest('label')).toHaveTextContent('3'));
        const bench = screen.getByRole('checkbox', { name: /^On pack bench/ });
        expect(bench.closest('label')).toHaveTextContent('14');
      }
    });

    it("should show the packer's name under To pack, fetching the roster only because a row needs it", async () => {
      const handled: OrderRecord = {
        ...syncedOrder,
        syncStatus: [],
        fulfillmentState: 'not-shipped',
        handledInOpenLinker: {
          stage: 'to-pack',
          workCount: 1,
          assignment: 'single',
          assignedToUserId: 'user-kasia',
        },
      };
      const listPackers = vi.fn().mockResolvedValue({
        packers: [{ id: 'user-kasia', username: 'kasia', online: true, stationLabel: null }],
      });
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([handled])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
        users: { listPackers },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;
      expect(await within(row).findByText('kasia')).toBeInTheDocument();
      expect(listPackers).toHaveBeenCalled();
    });

    it('should not fetch the packer roster when no row needs a name', async () => {
      const listPackers = vi.fn().mockResolvedValue({ packers: [] });
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
        users: { listPackers },
      });

      renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      expect(listPackers).not.toHaveBeenCalled();
    });

    const olCarrierRoute: OrderRecord['deliveryResolution'] = {
      source: 'rule',
      processorKind: 'ol_managed_carrier',
      processorConnectionId: 'conn-inpost',
      processorAvailable: true,
    };

    it('should show the packing stage and keep the destination off the row by default (#4562)', async () => {
      const handled: OrderRecord = {
        ...syncedOrder,
        syncStatus: [],
        fulfillmentState: 'not-shipped',
        handledInOpenLinker: { stage: 'packing', workCount: 1 },
      };
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([handled])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;
      expect(within(row).queryByText(/→ OpenLinker/)).toBeNull();
      expect(within(row).getByText('Packing')).toBeInTheDocument();
    });

    it('should NOT offer "Generate label" for an order whose work is on the pack bench (D46)', async () => {
      const handled: OrderRecord = {
        ...syncedOrder,
        fulfillmentState: 'not-shipped',
        deliveryResolution: olCarrierRoute,
        handledInOpenLinker: { stage: 'to-pack', workCount: 1 },
      };
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([handled])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;
      expect(within(row).queryByRole('link', { name: /generate label/i })).not.toBeInTheDocument();
    });

    it('should still offer "Generate label" for an order OpenLinker does not handle', async () => {
      const notHandled: OrderRecord = {
        ...syncedOrder,
        fulfillmentState: 'not-shipped',
        deliveryResolution: olCarrierRoute,
      };
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([notHandled])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;
      expect(within(row).getByRole('link', { name: /generate label/i })).toBeInTheDocument();
    });

    it('should show "Out of stock" from the persisted reason in the status details, not the phase twice', async () => {
      const waiting: OrderRecord = {
        ...syncedOrder,
        syncStatus: [],
        lifecyclePhase: 'held',
        fulfillmentBlockReason: 'routing-refused',
      };
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([waiting])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await findOrderRow('ALG-882414');
      const row = container.querySelector('.data-table__row') as HTMLElement;
      // #4562 - the row says the stage in one word; why it waits is in the details.
      expect(within(row).getByText('On hold')).toBeInTheDocument();
      const details = await openStatusDetails(userEvent.setup(), row);
      expect(within(details).getByText('Out of stock')).toBeInTheDocument();
      expect(within(details).queryByText('On hold')).not.toBeInTheDocument();
    });
  });

  it('should render the Ships chip but SUPPRESS the rider chip on the list (rider is non-actionable here)', async () => {
    const shopFulfilledWithRider: OrderRecord = {
      ...syncedOrder,
      fulfillmentState: 'not-shipped',
      // A source delivery method exists → the omp_fulfilled default reads as
      // shop-fulfilled (not no-method).
      sourceDeliveryMethodName: 'Kurier InPost',
      // omp_fulfilled default → shop-fulfilled outcome.
      deliveryResolution: {
        source: 'default',
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        processorAvailable: true,
      },
      // A rider is present, but on the list it's a non-actionable label - the
      // actionable banner + button live on the order-detail Delivery panel.
      deliveryRider: {
        rider: 'unmapped',
        candidateCarrier: { platformType: 'inpost', displayName: 'InPost' },
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([shopFulfilledWithRider])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;

    // The outcome chip is present, the rider chip label is not.
    expect(within(row).getByText('Not via OpenLinker')).toBeInTheDocument();
    expect(within(row).queryByText('Unmapped')).not.toBeInTheDocument();
  });

  it('should show status pills (not actions) once an invoice exists and the order is dispatched (#1713/#2552)', async () => {
    const richOrder: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_rich',
      fulfillmentState: 'dispatched',
      salesDocument: baseSalesDocumentView({
        orderId: 'ol_order_rich',
        documentKind: 'invoice',
        document: {
          kind: 'invoice',
          documentType: 'vat',
          status: 'issued',
          failureMode: null,
          failureCode: null,
          failureReason: null,
          regulatoryStatus: 'accepted',
          clearanceReference: 'KSEF-1',
          identity: {
            recordId: 'rec-1',
            connectionId: 'conn_invoicing_1',
            providerType: 'ksef',
            documentNumber: null,
            createdAt: '2026-01-15T10:00:00.000Z',
            completedAt: '2026-01-15T10:05:00.000Z',
            inFlightUntil: null,
          },
        },
      }),
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([richOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = container.querySelector('.data-table__row') as HTMLElement;

    expect(within(row).queryByRole('link', { name: /issue invoice/i })).not.toBeInTheDocument();
    expect(within(row).queryByRole('link', { name: /generate label/i })).not.toBeInTheDocument();
    // A fully accepted, already-issued invoice is "Issued" (done, plain ink) —
    // the row's single word, not the retired "Cleared" invoice-pill vocabulary.
    expect(within(row).getByText('Issued')).toBeInTheDocument();
    expect(within(row).getByText('Dispatched')).toBeInTheDocument();
  });
});

/**
 * Shared Order identity cell (#2091) — the Order column and the mobile card
 * title both render `OrderIdentityCell` now, and the five channel-label
 * consumers on this page all resolve through the plugin registry (#2088).
 */
describe('OrdersListPage — shared Order identity cell (#2091)', () => {
  const erliConnection: Connection = {
    ...sampleConnection,
    id: 'conn_erli_1',
    name: 'Erli Shop',
    platformType: 'erli',
  };
  const wooConnection: Connection = {
    ...sampleConnection,
    id: 'conn_woo_1',
    name: 'Woo Shop',
    platformType: 'woocommerce',
  };
  /**
   * Source `erli`, destination `woocommerce` — the two platforms the deleted
   * four-entry `CHANNEL_LABELS` map had no row for, so a consumer still reading
   * a local map renders `erli` / `woocommerce` raw and lowercase here.
   */
  const crossChannelOrder: OrderRecord = {
    ...syncedOrder,
    internalOrderId: 'ol_order_crosschannel',
    sourceConnectionId: 'conn_erli_1',
    syncStatus: [{ ...syncedOrder.syncStatus[0], destinationConnectionId: 'conn_woo_1' }],
  };

  function mockCrossChannelApi(): ReturnType<typeof createMockApiClient> {
    return createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([crossChannelOrder])) },
      connections: { list: vi.fn().mockResolvedValue([erliConnection, wooConnection]) },
    });
  }

  afterEach(() => {
    cleanup();
    // One test stubs `navigator` for the clipboard; without this the stub leaks
    // into every test after it in the file.
    vi.unstubAllGlobals();
  });

  it('renders the Order column as the products menu, thumbnail included', async () => {
    const withImage: OrderRecord = {
      ...syncedOrder,
      orderSnapshot: {
        ...syncedOrder.orderSnapshot,
        items: [
          {
            id: 'i1',
            quantity: 1,
            price: 84.2,
            name: 'Filtr kubełkowy AquaPro',
            imageUrl: 'https://cdn.example.test/filtr.jpg',
          },
        ],
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([withImage])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    const table = await screen.findByRole('table');
    const cell = table.querySelector('.order-cell') as HTMLElement;
    expect(cell).not.toBeNull();
    expect(cell.querySelector('.product-thumbnail img')).toHaveAttribute(
      'src',
      'https://cdn.example.test/filtr.jpg'
    );
    expect(within(cell).getByText('Filtr kubełkowy AquaPro')).toBeInTheDocument();
    expect(container.querySelector('.orders-cell-stack .order-cell')).not.toBeNull();

    // The order link moved into the menu that opens from the product.
    await userEvent.setup().click(within(cell).getByRole('button', { name: 'Products and order ID ALG-882414' }));
    expect(await screen.findByRole('link', { name: 'ALG-882414' })).toHaveAttribute(
      'href',
      '/orders/ol_order_synced'
    );
  });

  it('no longer renders the entity-label__id chip inside the Order cell', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const cell = container.querySelector('.order-cell') as HTMLElement;
    // The shortened id is the NAME's fallback now, so it must never sit beside a
    // real order number competing with it.
    expect(cell.querySelector('.entity-label__id')).toBeNull();
    expect(container.querySelector('.entity-label__id')).toBeNull();
  });

  it('copies the FULL internal order id, not the shortened display form', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);

    const longIdOrder: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_a3f24b09c4d1486789abcdef01234567',
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([longIdOrder])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // userEvent installs its own clipboard, so the stub goes in after the menu opens.
    await userEvent.setup().click(await findOrderRow('ALG-882414'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Copy internal order ID for order ALG-882414',
      })
    );

    expect(writeText).toHaveBeenCalledWith('ol_order_a3f24b09c4d1486789abcdef01234567');
  });

  it('counts EVERY line item in "and N other products", not only the named ones', async () => {
    // Pre-#2091 the page derived `+N` from `itemsSummary()`, which dropped the
    // nameless lines BEFORE counting — so this order read `+0` here while the
    // same order read `+2` on Shipments and Invoices (`buildOrderSummary`, #1995).
    const partiallyNamed: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_partial',
      orderSnapshot: {
        ...syncedOrder.orderSnapshot,
        items: [
          { id: 'i1', quantity: 1, price: 40, name: 'Filtr kubełkowy AquaPro' },
          { id: 'i2', quantity: 1, price: 22.1 },
          { id: 'i3', quantity: 1, price: 22.1 },
        ],
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([partiallyNamed])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const cell = container.querySelector('.order-cell') as HTMLElement;
    expect(within(cell).getByText('and 2 other products')).toBeInTheDocument();
  });

  it('falls back to the order reference when the first item carries no name', async () => {
    // The cell reads item[0] verbatim, like `buildOrderSummary` on the other two
    // lists, and keeps the known count rather than dropping it.
    const namelessLead: OrderRecord = {
      ...syncedOrder,
      internalOrderId: 'ol_order_nameless',
      orderSnapshot: {
        ...syncedOrder.orderSnapshot,
        items: [
          { id: 'i1', quantity: 1, price: 40 },
          { id: 'i2', quantity: 1, price: 22.1, name: 'Wkład węglowy' },
        ],
      },
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([namelessLead])) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const cell = container.querySelector('.order-cell') as HTMLElement;
    // Never a later line promoted to the headline: the first line is unnamed.
    expect(within(cell).getByText('ALG-882414')).toBeInTheDocument();
    expect(within(cell).getByText('and 1 other product')).toBeInTheDocument();
    expect(within(cell).queryByText('Wkład węglowy')).not.toBeInTheDocument();
  });

  it('renders the mobile card title from the SAME cell as the desktop column', async () => {
    const viewport = mockMobileViewport();
    // Asserting the Copy button EXISTS on the card is not asserting it works —
    // and "works" is what the no-`rowHref` premise below buys (#2090 shipped a
    // card whose Copy copied AND navigated away).
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await screen.findAllByRole('button', { name: orderRowName('ALG-882414') });
      expect(container.querySelector('table')).toBeNull();

      const title = container.querySelector('.data-table__card-title') as HTMLElement;
      const cell = title.querySelector('.order-cell') as HTMLElement;
      expect(cell).not.toBeNull();
      expect(cell.querySelector('.product-thumbnail')).not.toBeNull();
      // The load-bearing premise, pinned rather than assumed: `DataTableCard`
      // wraps `title` + `subtitle` in the row's `<Link>` only when a `rowHref`
      // exists, and this page passes none. Adding one would nest this cell's own
      // link and button inside an anchor — invalid, and the clicks would bubble to
      // the card link, which is exactly the bug #2090 shipped. Every assertion
      // below still passes on that broken shape, so this is the one that fails.
      expect(title.closest('a')).toBeNull();
      // The card is not `rowHref`-linked (this page uses `expandable`), so the
      // cell's own link and Copy button are legal here — and they are the point:
      // the pre-#2091 card had its own hand-rolled `EntityLabel`.
      await userEvent.setup().click(within(cell).getByRole('button', { name: orderRowName('ALG-882414') }));
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      expect(await screen.findByRole('link', { name: 'ALG-882414' })).toHaveAttribute(
        'href',
        '/orders/ol_order_synced'
      );
      fireEvent.click(screen.getByRole('button', { name: /^Copy internal order ID/ }));
      expect(writeText).toHaveBeenCalledWith('ol_order_synced');
      // The item name now belongs to the title, so the summary block must not
      // print it a second time twenty pixels lower.
      const card = container.querySelector('.data-table__card') as HTMLElement;
      expect(within(card).getAllByText('Filtr kubełkowy AquaPro')).toHaveLength(1);
    } finally {
      viewport.restore();
    }
  });

  it('captures demo_order_opened from the order link in the mobile card menu', async () => {
    const viewport = mockMobileViewport();
    try {
      const mockApi = createMockApiClient({
        orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
        connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
      });
      captureDemoEvent.mockClear();

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await screen.findAllByRole('button', { name: orderRowName('ALG-882414') });
      const title = container.querySelector('.data-table__card-title') as HTMLElement;
      const user = userEvent.setup();
      await user.click(within(title).getByRole('button', { name: orderRowName('ALG-882414') }));
      fireEvent.click(await screen.findByRole('link', { name: 'ALG-882414' }));

      expect(captureDemoEvent).toHaveBeenCalledWith('demo_order_opened', {});
    } finally {
      viewport.restore();
    }
  });

  it('keeps the folded channel chip under the order name, with its registry label', async () => {
    // The fold is CSS-driven (`.orders-order-channel`, hidden ≥1024px) - this
    // pins the render branch INSIDE the order cell's stack. It names the sales
    // channel only, never the destination (#4562).
    const mockApi = mockCrossChannelApi();

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const stack = container.querySelector('.orders-cell-stack') as HTMLElement;
    const fold = stack.querySelector('.orders-order-channel') as HTMLElement;
    expect(fold).not.toBeNull();
    expect(fold.querySelector('.connection-chip[data-channel="erli"] .connection-chip__reveal')?.textContent).toBe('Erli');
    expect(within(fold).queryByText('→ WooCommerce')).toBeNull();
    // The fold is a SIBLING of the identity cell, not inside its body.
    expect(fold.closest('.order-cell')).toBeNull();
  });

  it('resolves the standalone Channel column label from the registry', async () => {
    const mockApi = mockCrossChannelApi();

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    // Two `erli` pills render on the desktop row — the order cell's fold and the
    // Channel column. Exclude the fold to assert the column's own lookup.
    const columnPill = Array.from(
      container.querySelectorAll('.connection-chip[data-channel="erli"] .connection-chip__reveal')
    ).find((pill) => pill.closest('.orders-order-channel') === null);
    expect(columnPill?.textContent).toBe('Erli');
    // The destination is a separate field of the column, hidden by default (#4562).
    expect(columnPill?.closest('td')?.textContent).not.toContain('→ WooCommerce');
  });

  it('resolves the mobile-card subtitle channel label from the registry', async () => {
    const viewport = mockMobileViewport();
    try {
      const mockApi = mockCrossChannelApi();

      const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      await screen.findAllByRole('button', { name: orderRowName('ALG-882414') });
      const subtitle = container.querySelector('.orders-card-sub') as HTMLElement;
      expect(subtitle.querySelector('.connection-chip[data-channel="erli"] .connection-chip__reveal')?.textContent).toBe(
        'Erli'
      );
      // Same rule as the desktop row (#4562): no "→ destination" on the card.
      expect(subtitle.textContent).not.toContain('→');
    } finally {
      viewport.restore();
    }
  });

  it('resolves the bulk-dispatch per-row source label from the registry', async () => {
    const user = userEvent.setup();
    const mockApi = mockCrossChannelApi();

    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await findOrderRow('ALG-882414');
    await user.click(await screen.findByRole('checkbox', { name: 'Select ol_order_crosschannel' }));
    await user.click(screen.getByRole('button', { name: 'Dispatch 1' }));

    // The dialog portals outside the render container, so query the document.
    const source = document.querySelector('.bulk-dispatch__src') as HTMLElement;
    expect(source).not.toBeNull();
    expect(source.textContent).toBe('Erli');
  });

  it('resolves the peek source label from the registry', async () => {
    const user = userEvent.setup();
    const mockApi = mockCrossChannelApi();

    const { container } = renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    await user.click(container.querySelector('.data-table__row') as HTMLElement);

    // #4526 - the peek header names the source channel (the destination left the header).
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText(/Erli/).length).toBeGreaterThan(0);
  });
});

describe('OrdersListPage — lifecycle phase (#2310)', () => {
  afterEach(cleanup);

  const phaseSummary = {
    total: 3,
    cancelled: 0,
    vendorAuthoritative: 0,
    delivered: 0,
    inTransit: 0,
    fulfillmentFailed: 0,
    held: 0,
    amending: 0,
    blocked: 2,
    ready: 1,
  };

  it('should headline the phase and leave a successful sync unsaid', async () => {
    // AC1 / ADR-059 — health answers "is something wrong", the phase answers
    // "what stage is it at". Both must be readable on the same row.
    const blocked: OrderRecord = { ...syncedOrder, lifecyclePhase: 'blocked' };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([blocked])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = screen.getByRole('button', { name: orderRowName('ALG-882414') }).closest('tr') as HTMLElement;
    // #4562 - the phase is the row's one word; a successful sync is not shown at all.
    expect(within(row).getByText('Blocked')).toBeInTheDocument();
    expect(within(row).queryByText('Synced')).toBeNull();
  });

  it('should keep a failed-sync health badge in the details when the word comes from the phase (#4562)', async () => {
    const user = userEvent.setup();
    const blocked: OrderRecord = { ...failedOrder, lifecyclePhase: 'blocked' };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([blocked])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    const row = (await findOrderRow('ALG-FAIL')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Blocked')).toBeInTheDocument();
    const details = await openStatusDetails(user, row);
    expect(within(details).getByText('Sync failed')).toBeInTheDocument();
    expect(within(details).queryByText('Blocked')).toBeNull();
  });

  // #2441 review S1 — the ACCUMULATED row. #2288's packed tick, #1108's SLA
  // badge and #2310's phase badge had never been rendered together, which is
  // exactly the composition the style-guide amendment (#2081 rule 2, ADR-059
  // exception) now permits. Pins I1/I2 empirically rather than by review.
  it('should render the packed tick, late warning and phase on one row (#2441)', async () => {
    const composed: OrderRecord = {
      ...syncedOrder,
      lifecyclePhase: 'blocked',
      packedAt: '2026-01-15T11:00:00.000Z',
      slaState: 'overdue',
      fulfillmentState: 'not-shipped',
      dispatchByAt: '2026-01-15T09:00:00.000Z',
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([composed])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    const row = screen.getByRole('button', { name: orderRowName('ALG-882414') }).closest('tr') as HTMLElement;
    // The signals coexist and stay independently readable. Since #4562 the
    // late order reads as a warning with its hours, and a sync that worked is not news.
    expect(within(row).queryByText('Synced')).toBeNull();
    expect(within(row).getByText('Blocked')).toBeInTheDocument();
    expect(within(row).getByText('Packed')).toBeInTheDocument();
    expect(within(row).getByText(/^Late by \d+ h$/)).toBeInTheDocument();
  });

  it('should render nothing for a payload predating the phase field', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    const row = (await findOrderRow('ALG-882414')).closest('tr') as HTMLElement;
    expect(within(row).getByText('In progress')).toBeInTheDocument();
    expect(within(row).queryByText('Ready')).toBeNull();
  });

  // #2441 review I3 — the dispatch-risk page's most useful states (the
  // `on_track` bucket, and the `noDeadlinesAnywhere` configuration diagnostic)
  // are only reachable when nothing is breaching, so gating its sole entry
  // point on a breach made them unreachable from the UI.
  it('should link to the dispatch-risk page even when nothing is breaching (#2441)', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-882414');
    // #4562 - the link moved from the "Needs a look" row into the Filters panel.
    await userEvent.setup().click(await screen.findByTestId('orders-filter-toggle'));
    const link = await screen.findByRole('link', { name: /dispatch risk/i });
    expect(link).toHaveAttribute('href', '/orders/dispatch-risk');
    // #2441 review I4 — carries the ≥44 px coarse-pointer tap-target class.
    expect(link).toHaveClass('nav-link');
  });

  it('should hide a zero-count chip and render the ones with orders behind them', async () => {
    const mockApi = createMockApiClient({
      orders: {
        list: vi.fn().mockResolvedValue(paginated([syncedOrder])),
        lifecycleSummary: vi.fn().mockResolvedValue(phaseSummary),
      },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // #4562 - Stage is the first section of the Filters panel.
    await userEvent.setup().click(await screen.findByTestId('orders-filter-toggle'));
    expect(await screen.findByRole('radio', { name: /^Blocked\s*2/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Ready\s*1/ })).toBeInTheDocument();
    // Structurally 0 until Waves 2/4 supply a producer — a dead option, so hidden.
    expect(screen.queryByRole('radio', { name: /^On hold/ })).toBeNull();
    expect(screen.queryByRole('radio', { name: /^Change pending/ })).toBeNull();
  });

  it('should set ?phase= when a chip is clicked and clear it when clicked again', async () => {
    // AC2 — the round trip, including the deselect that must restore the full list.
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({
      orders: { list, lifecycleSummary: vi.fn().mockResolvedValue(phaseSummary) },
    });
    const user = userEvent.setup();

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await user.click(await screen.findByTestId('orders-filter-toggle'));
    await user.click(await screen.findByRole('radio', { name: /^Blocked\s*2/ }));

    await vi.waitFor(() => {
      expect(list.mock.calls[list.mock.calls.length - 1][0]).toMatchObject({ phase: 'blocked' });
    });
    expect(captureDemoEvent).toHaveBeenCalledWith('demo_orders_filtered', {
      filter: 'phase',
      value: 'blocked',
    });

    await user.click(await screen.findByRole('radio', { name: 'Any stage' }));

    await vi.waitFor(() => {
      const [filters, pagination] = list.mock.calls[list.mock.calls.length - 1];
      expect(filters.phase).toBeUndefined();
      // Any filter change resets paging (the documented one-write rule).
      expect(pagination).toMatchObject({ offset: 0 });
    });
  });

  it('should arrive already filtered from a bookmarked ?phase= link and keep the chip mounted at zero', async () => {
    const list = vi.fn().mockResolvedValue(paginated([]));
    const mockApi = createMockApiClient({
      orders: {
        list,
        lifecycleSummary: vi.fn().mockResolvedValue({ ...phaseSummary, total: 0, blocked: 0 }),
      },
    });

    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      route: '/orders?phase=blocked',
    });

    // Gating on the count alone would unmount the only control for an applied
    // filter exactly when its last order moved on (#2100's lesson).
    await userEvent.setup().click(await screen.findByTestId('orders-filter-toggle'));
    expect(await screen.findByRole('radio', { name: /^Blocked/ })).toBeChecked();
    expect(list.mock.calls[0][0]).toMatchObject({ phase: 'blocked' });
  });

  it('should ignore an unrecognised phase in the URL rather than passing it through', async () => {
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      route: '/orders?phase=returned',
    });

    await findOrderRow('ALG-882414');
    // A stale bookmark shows the operator their orders, not a server rejection.
    expect(list.mock.calls[0][0].phase).toBeUndefined();
  });
});

describe('OrdersListPage — hold surfacing (#2342)', () => {
  it('should badge a held order in the Status group from the shared renderer', async () => {
    const list = vi
      .fn()
      .mockResolvedValue(paginated([{ ...syncedOrder, activeHoldReason: 'stock-shortfall' }]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // Whatever `OrderHoldBadge` renders is what BOTH the desktop status details
    // and the mobile card show - one component, mounted twice.
    const row = (await findOrderRow('ALG-882414')).closest('tr') as HTMLElement;
    const details = await openStatusDetails(userEvent.setup(), row);
    expect(within(details).getByText('On hold - Stock shortfall')).toBeInTheDocument();
  });

  it('should render no hold badge for an order that is not held', async () => {
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await screen.findAllByRole('button', { name: orderRowName('ALG-882414') });
    expect(screen.queryByText(/^On hold - /)).not.toBeInTheDocument();
  });

  it('should round-trip ?hold= through the URL and reset the offset', async () => {
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({ orders: { list } });
    const user = userEvent.setup();

    // Start on page 2 so the offset drop is observable.
    renderWithProviders(<OrdersListPage />, { apiClient: mockApi, route: '/orders?offset=20' });

    // #3599 - the hold reason has its own section in the Filters panel.
    await user.click(await screen.findByTestId('orders-filter-toggle'));
    const holdReasons = await screen.findByRole('radiogroup', { name: 'Hold reason' });
    await user.click(within(holdReasons).getByRole('radio', { name: /^Address invalid/ }));

    await vi.waitFor(() => {
      const [filters, pagination] = list.mock.calls[list.mock.calls.length - 1];
      expect(filters).toMatchObject({ holdReason: 'address-invalid' });
      expect(pagination).toMatchObject({ offset: 0 });
    });

    // And back to unfiltered.
    await user.click(within(holdReasons).getByRole('radio', { name: /^Any hold reason/ }));

    await vi.waitFor(() => {
      expect(list.mock.calls[list.mock.calls.length - 1][0].holdReason).toBeUndefined();
    });
  });

  it('should arrive already filtered from a bookmarked ?hold= link', async () => {
    const list = vi.fn().mockResolvedValue(paginated([]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      route: '/orders?hold=fraud-review',
    });

    await vi.waitFor(() => {
      expect(list.mock.calls[0][0]).toMatchObject({ holdReason: 'fraud-review' });
    });
  });

  it('should ignore an unrecognised ?hold= rather than passing it through', async () => {
    // A stale bookmark should show the operator their orders, not a 400 the
    // server would answer for a reason this build does not know.
    const list = vi.fn().mockResolvedValue(paginated([syncedOrder]));
    const mockApi = createMockApiClient({ orders: { list } });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi, route: '/orders?hold=nonsense' });

    await vi.waitFor(() => {
      expect(list.mock.calls[0][0].holdReason).toBeUndefined();
    });
  });
});

describe('unrecognised fulfillmentState degrades one cell, not the page (#2678)', () => {
  // The regression this guards is NOT that the badge resolver returned the
  // wrong object — a lib-only test would pass against a fix that still crashed
  // the page. It is that the throw happened inside a `DataTable` cell renderer,
  // so React unmounted the whole route. This test therefore drives the value
  // through the real query -> page -> table -> cell path and asserts the page
  // still rendered.
  const unknownStateOrder = {
    ...syncedOrder,
    internalOrderId: 'ol_order_unknown_state',
    orderSnapshot: { ...syncedOrder.orderSnapshot, orderNumber: 'ALG-UNKNOWN' },
    // Deliberately cast: this is exactly the value the closed union promises
    // cannot arrive, and exactly what a rolling deploy puts on the wire.
    fulfillmentState: 'teleported',
  } as unknown as OrderRecord;

  it('still renders the list, and every other row, when a row carries an unknown state', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([unknownStateOrder, syncedOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    // The page survived: the offending row renders...
    expect(await findOrderRow('ALG-UNKNOWN')).toBeInTheDocument();
    // ...and so does its neighbour, which the pre-fix crash also took down.
    expect(screen.getByRole('button', { name: orderRowName('ALG-882414') })).toBeInTheDocument();
  });

  it('names the unrecognised value rather than claiming the order is not shipped', async () => {
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([unknownStateOrder])) },
    });

    renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

    await findOrderRow('ALG-UNKNOWN');
    expect(screen.getAllByText('Unknown (teleported)').length).toBeGreaterThan(0);
    // No BADGE may claim "Not shipped" — the silent-fallback failure mode this
    // fix exists to avoid. The filter dropdown legitimately offers it as an
    // <option>, so the assertion is on what renders as a row signal, not on the
    // string appearing anywhere on the page.
    const notShipped = screen.queryAllByText('Not shipped');
    expect(notShipped.every((el) => el.tagName === 'OPTION')).toBe(true);
  });

  /**
   * The two-stage total (#2947). Both properties are acceptance criteria of
   * the epic, and both are about what the page does when the count is NOT
   * there: the rows must still be, and the missing number must never be
   * rendered as a zero.
   */
  describe('two-stage total (#2947)', () => {
    // A page reported FULL, so the rows imply no exact total and the count is
    // genuinely needed - a short page would answer it without a request.
    const fullPage = { items: [syncedOrder], limit: 1, offset: 0 };

    it('renders its rows while the count is still in flight', async () => {
      const mockApi = createMockApiClient({
        orders: {
          listRows: vi.fn().mockResolvedValue(fullPage),
          count: vi.fn().mockReturnValue(new Promise(() => {})),
        },
      });

      renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      expect(await findOrderRow('ALG-882414')).toBeInTheDocument();
      expect(screen.getAllByText('1+').length).toBeGreaterThan(0);
    });

    it('keeps the placeholder when the count FAILS, and never renders it as 0', async () => {
      const mockApi = createMockApiClient({
        orders: {
          listRows: vi.fn().mockResolvedValue(fullPage),
          count: vi.fn().mockRejectedValue(new Error('count blew up')),
        },
      });

      renderWithProviders(<OrdersListPage />, { apiClient: mockApi });

      expect(await findOrderRow('ALG-882414')).toBeInTheDocument();
      // A failed read must not become a positive claim that nothing matched.
      expect(await screen.findByTitle(/could not be loaded/i)).toBeInTheDocument();
      expect(screen.getAllByText('1+').length).toBeGreaterThan(0);
    });
  });
});

describe('Sync now (#4462)', () => {
  // #4462 - pull new orders in from the list, without opening the connection page.
  it('should open the order fetch for an active order source when Sync now is clicked', async () => {
    const user = userEvent.setup();
    const orderSource: Connection = {
      ...sampleConnection,
      enabledCapabilities: ['OrderSource'],
      supportedCapabilities: ['OrderSource'],
    };
    const mockApi = createMockApiClient({
      orders: { list: vi.fn().mockResolvedValue(paginated([syncedOrder])) },
      connections: { list: vi.fn().mockResolvedValue([orderSource]) },
    });
    renderWithProviders(<OrdersListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await user.click(await screen.findByTestId('orders-sync-now'));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Allegro Store');
    // The order fetch adds a second select (read position), so pick the job one by its label.
    expect(within(dialog).getByLabelText('Job type')).toHaveValue('marketplace.orders.poll');
  });
});
