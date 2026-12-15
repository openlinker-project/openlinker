import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../shared/api/api-error';
import { PermissionValues } from '../../shared/auth/session.types';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import { cumulativeRevenue, localDay, revenueUntil } from './start-page.lib';
import { StartPage } from './start-page';

type Overrides = Parameters<typeof createMockApiClient>[0];

const quietTrust = {
  generatedAt: '2026-12-14T10:00:00.000Z',
  worstStatus: 'fresh',
  connections: [
    {
      connectionId: 'conn-1',
      connectionName: 'Sklep główny',
      platformType: 'allegro',
      connectionStatus: 'active',
      status: 'fresh',
      lastPollAt: new Date(Date.now() - 60_000).toISOString(),
      lastOrderIngestedAt: new Date(Date.now() - 120_000).toISOString(),
      connectionCreatedAt: '2026-01-01T00:00:00.000Z',
      earliestOrderDate: null,
      expectedIntervalMs: null,
      staleAfterMs: null,
    },
  ],
};

function client(overrides: Overrides = {}): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    ...overrides,
    analyticsTrust: { getTrust: vi.fn().mockResolvedValue(quietTrust), ...overrides.analyticsTrust },
    automations: {
      listAll: vi.fn().mockResolvedValue({ items: [], droppedCount: 0, envelopeUnreadable: false }),
      ...overrides.automations,
    },
    customers: { count: vi.fn().mockResolvedValue({ total: 3 }), ...overrides.customers },
    listings: {
      count: vi.fn().mockResolvedValue({
        total: 12,
        lifecycleCounts: { Active: 12, Invalid: 0, Draft: 0, Ended: 0, Unsynced: 0 },
      }),
      ...overrides.listings,
    },
    products: { count: vi.fn().mockResolvedValue({ total: 40 }), ...overrides.products },
  } as Overrides);
}

function busyOverrides(): Overrides {
  return {
    orders: {
      pipelineSummary: vi.fn().mockResolvedValue({
        new: 12,
        toPack: 17,
        packed: 6,
        shipped: 31,
        delivered: 24,
        failed: 2,
        dueToday: 4,
      }),
    },
    connections: {
      list: vi.fn().mockResolvedValue([
        { ...sampleConnection, id: 'conn-1', name: 'Sklep główny', platformType: 'allegro', status: 'needs_reauth' },
      ]),
    },
    syncJobs: { list: vi.fn().mockResolvedValue({ items: [], total: 3, limit: 1, offset: 0 }) },
  } as Overrides;
}

describe('StartPage', () => {
  it('should show the order flow, its problems and the urgent count when there is work', async () => {
    renderWithProviders(<StartPage />, { apiClient: client(busyOverrides()), sessionAdapter: createAuthenticatedSessionAdapter() });

    const pack = await screen.findByRole('link', { name: 'Pack 17' });
    expect(pack).toHaveAttribute('href', '/bench');
    expect(screen.getByRole('link', { name: '2 did not reach the shop' })).toHaveAttribute('href', '/orders/failed');
    expect(screen.getByRole('link', { name: 'Dispatch risk: 4 due today' })).toHaveAttribute('href', '/orders/dispatch-risk');
    expect(screen.getByText(/92 orders by/)).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/connections/conn-1');
    expect(screen.getByRole('link', { name: 'Check 3' })).toHaveAttribute('href', '/jobs-logs?status=dead');
    // failed orders, one broken connection, dead jobs are urgent; the deadline is a warning
    expect(await screen.findByText(/4 things to do, 3 urgent\./)).toBeInTheDocument();
  });

  it('should say nothing is waiting and show no problem links when everything is done', async () => {
    renderWithProviders(<StartPage />, { apiClient: client(), sessionAdapter: createAuthenticatedSessionAdapter() });

    expect(await screen.findByText(/Nothing is waiting\./)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Pack \d/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /did not reach the shop/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Sign in again/ })).not.toBeInTheDocument();
    expect(await screen.findByText('All passed')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: '40 products' })).toHaveAttribute('href', '/products');
  });

  it('should list every live connection, with the trust read adding times only where it has them', async () => {
    const list = vi.fn().mockResolvedValue([
      { ...sampleConnection, id: 'conn-1', name: 'Sklep główny', platformType: 'allegro' },
      { ...sampleConnection, id: 'conn-2', name: 'Magazyn', platformType: 'prestashop' },
      { ...sampleConnection, id: 'conn-3', name: 'Kurier', platformType: 'inpost', status: 'disabled' },
      { ...sampleConnection, id: 'conn-4', name: 'Stary sklep', platformType: 'prestashop', status: 'archived' },
      { ...sampleConnection, id: 'conn-5', name: 'Sklep Erli', platformType: 'erli', status: 'error' },
    ]);
    renderWithProviders(<StartPage />, {
      apiClient: client({ connections: { list } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const tile = (await screen.findByRole('link', { name: 'Connections and sync' })).closest('section');
    if (!tile) throw new Error('connections tile missing');
    const row = async (name: string): Promise<HTMLElement> => {
      const el = (await within(tile).findByText(name)).closest('li');
      if (!el) throw new Error(`${name} row missing`);
      return el;
    };
    expect(within(await row('Sklep główny')).getByText(/^Orders /)).toBeInTheDocument();
    expect(within(await row('Magazyn')).getByText('Working')).toBeInTheDocument();
    expect(within(await row('Kurier')).getByText('Turned off')).toBeInTheDocument();
    expect(within(tile).queryByText('Stary sklep')).not.toBeInTheDocument();
    expect(within(await row('Sklep Erli')).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/connections/conn-5');
    expect(await screen.findByText(/, as of .+\. 1 thing to do, 1 urgent\./)).toBeInTheDocument();
  });

  it('should label an empty sales figure with the reporting currency', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({
        analyticsSettings: {
          getSettings: vi.fn().mockResolvedValue({
            displayCurrency: 'PLN',
            displayCurrencySource: 'default',
            rateBasis: 'current',
            includeBackfilledTaxRatesInNetSales: false,
            netGrossBasis: 'gross',
            trackMargin: true,
            updatedAt: null,
            updatedByUserId: null,
          }),
        },
      } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const sales = (await screen.findByRole('link', { name: 'Sales' })).closest('section');
    if (!sales) throw new Error('sales tile missing');
    expect(await within(sales).findByText(/^PLN\s?0\.00$/)).toBeInTheDocument();
  });

  it('should show a retry instead of a zero when a tile read fails, and recover on retry', async () => {
    const count = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('boom', 500, null))
      .mockResolvedValue({ total: 40 });
    renderWithProviders(<StartPage />, {
      apiClient: client({ products: { count } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const catalog = (await screen.findByRole('link', { name: 'Catalogue and offers' })).closest('section');
    if (!catalog) throw new Error('catalogue tile missing');
    expect(await within(catalog).findByText('Could not load this.')).toBeInTheDocument();
    expect(within(catalog).queryByText(/^0/)).not.toBeInTheDocument();

    await userEvent.click(within(catalog).getByRole('button', { name: 'Try again' }));
    // The retry button unmounts; focus stays in the tile on its heading link.
    expect(within(catalog).getByRole('link', { name: 'Catalogue and offers' })).toHaveFocus();
    expect(await within(catalog).findByRole('link', { name: '40 products' })).toBeInTheDocument();
  });

  it('should show a 403 as a fact about the role, with no retry', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({ products: { count: vi.fn().mockRejectedValue(new ApiError('no', 403, null)) } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const catalog = (await screen.findByRole('link', { name: 'Catalogue and offers' })).closest('section');
    if (!catalog) throw new Error('catalogue tile missing');
    expect(await within(catalog).findByText('Your role cannot see this.')).toBeInTheDocument();
    expect(within(catalog).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('should show a retry and no zero when the orders read fails, and keep the summary to the date', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({
        orders: { pipelineSummary: vi.fn().mockRejectedValue(new ApiError('boom', 500, null)) },
      } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const orders = (await screen.findByRole('link', { name: "Today's orders" })).closest('section');
    if (!orders) throw new Error('orders tile missing');
    expect(await within(orders).findByText('Could not load this.')).toBeInTheDocument();
    expect(within(orders).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(orders).queryByText(/^0$/)).not.toBeInTheDocument();
    expect(within(orders).queryByText(/orders? by/)).not.toBeInTheDocument();
    // Every other read answered, but "nothing is waiting" from a failed read would be false.
    await screen.findByText('All passed');
    expect(screen.queryByText(/Nothing is waiting|to do/)).not.toBeInTheDocument();
  });

  it('should show a skeleton while the orders read is loading', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({ orders: { pipelineSummary: vi.fn(() => new Promise(() => undefined)) } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const orders = (await screen.findByRole('link', { name: "Today's orders" })).closest('section');
    if (!orders) throw new Error('orders tile missing');
    expect(orders).toHaveAttribute('aria-busy', 'true');
    expect(within(orders).getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(within(orders).queryByText(/^0$/)).not.toBeInTheDocument();
  });

  it('should render "To pack" without a link and hide Pack when OMS routing is off', async () => {
    const routingOff = { rows: [{ question: 'sourcing', state: 'default' }], attention: {}, presets: [], applied: null };
    const getStatus = vi.fn().mockResolvedValue(routingOff);
    renderWithProviders(<StartPage />, {
      apiClient: client({
        ...busyOverrides(),
        fulfillmentAuthority: { getStatus },
      } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await waitFor(() => expect(screen.getByText('To pack')).toBeInTheDocument());
    await waitFor(() => expect(getStatus).toHaveBeenCalled());
    // Let the routing answer settle before asserting the stage stayed unlinked.
    await screen.findByText(/orders by/);
    expect(screen.getByText('To pack').closest('a')).toBeNull();
    expect(screen.queryByRole('link', { name: /^Pack \d/ })).not.toBeInTheDocument();
  });

  it('should refetch the counts with the clock and roll the day over at midnight on a page left open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-14T23:58:30Z') });
    const apiClient = client(busyOverrides());
    renderWithProviders(<StartPage />, { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() });

    const label = await screen.findByText(/92 orders by/);
    const before = label.textContent;
    expect(apiClient.orders.pipelineSummary).toHaveBeenCalledTimes(1);
    expect(apiClient.orders.pipelineSummary).toHaveBeenCalledWith({
      from: '2026-12-14T00:00:00.000Z',
      to: '2026-12-15T00:00:00.000Z',
    });
    const salesCalls = vi.mocked(apiClient.analytics.getSales).mock.calls.length;
    const jobsCalls = vi.mocked(apiClient.syncJobs.list).mock.calls.length;

    // Same day, one tick later: the counts are read again and the "by" time is the time of that read.
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await waitFor(() => expect(apiClient.orders.pipelineSummary).toHaveBeenCalledTimes(2));
    expect(apiClient.orders.pipelineSummary).toHaveBeenLastCalledWith({
      from: '2026-12-14T00:00:00.000Z',
      to: '2026-12-15T00:00:00.000Z',
    });
    expect(vi.mocked(apiClient.analytics.getSales).mock.calls.length).toBeGreaterThan(salesCalls);
    expect(vi.mocked(apiClient.syncJobs.list).mock.calls.length).toBeGreaterThan(jobsCalls);
    await waitFor(() => expect(screen.getByText(/92 orders by/).textContent).not.toBe(before));

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await waitFor(() =>
      expect(apiClient.orders.pipelineSummary).toHaveBeenCalledWith({
        from: '2026-12-15T00:00:00.000Z',
        to: '2026-12-16T00:00:00.000Z',
      }),
    );
    expect(apiClient.analytics.getSales).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-12-15', to: '2026-12-15' }));
  });

  it('should replace the page with the first steps on a new install', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({ connections: { list: vi.fn().mockResolvedValue([]) } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByRole('heading', { name: 'First steps' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Choose a shop' })).toHaveAttribute('href', '/adapters');
    expect(screen.getByRole('link', { name: 'Set up' })).toHaveAttribute('href', '/settings/sales-documents');
    expect(screen.getByText(/4 steps left before the first order/)).toBeInTheDocument();
    expect(screen.queryByText("Today's orders")).not.toBeInTheDocument();
  });

  it('should hide the automations tile and write buttons from a viewer', async () => {
    const viewerPermissions = PermissionValues.filter((p) => p.endsWith(':read') && p !== 'automations:read');
    renderWithProviders(<StartPage />, {
      apiClient: client(busyOverrides()),
      sessionAdapter: createAuthenticatedSessionAdapter({
        id: 'viewer',
        username: 'viewer',
        email: null,
        role: 'viewer',
        permissions: viewerPermissions,
      }),
    });

    expect(await screen.findByRole('link', { name: '2 did not reach the shop' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Needs signing in')).toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Automations' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Pack \d/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in again' })).not.toBeInTheDocument();
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('StartPage in Europe/Warsaw', () => {
  const originalTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Europe/Warsaw';
  });
  afterAll(() => {
    process.env.TZ = originalTz;
  });

  async function windowsAt(instant: string): Promise<ReturnType<typeof createMockApiClient>> {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
    const apiClient = client();
    renderWithProviders(<StartPage />, { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() });
    await waitFor(() => expect(apiClient.orders.pipelineSummary).toHaveBeenCalled());
    await waitFor(() => expect(apiClient.analytics.getSales).toHaveBeenCalledTimes(2));
    return apiClient;
  }

  it('should send the local day, not the UTC day, to the pipeline and sales reads', async () => {
    const apiClient = await windowsAt('2026-12-14T09:00:00Z');
    expect(apiClient.orders.pipelineSummary).toHaveBeenCalledWith({
      from: '2026-12-13T23:00:00.000Z',
      to: '2026-12-14T23:00:00.000Z',
    });
    expect(apiClient.analytics.getSales).toHaveBeenCalledWith({ from: '2026-12-13', to: '2026-12-14', granularity: 'hour' });
    expect(apiClient.analytics.getSales).toHaveBeenCalledWith({ from: '2026-12-06', to: '2026-12-07', granularity: 'hour' });
  });

  it('should send a 23-hour window on the spring clock change', async () => {
    const apiClient = await windowsAt('2026-03-29T10:00:00Z');
    expect(apiClient.orders.pipelineSummary).toHaveBeenCalledWith({
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T22:00:00.000Z',
    });
    expect(apiClient.analytics.getSales).toHaveBeenCalledWith({ from: '2026-03-28', to: '2026-03-29', granularity: 'hour' });
    expect(cumulativeRevenue([], localDay(new Date())).hours).toBe(23);
  });
});

describe('revenueUntil', () => {
  it('should prorate the hour that holds the cut-off, so last week does not get the rest of that hour', () => {
    const day = localDay(new Date(2026, 11, 7, 12));
    const hour = (h: number): string => new Date(day.start.getTime() + h * 3_600_000).toISOString();
    const trend = [
      { hour: hour(1), revenue: 100, orderCount: 1 },
      { hour: hour(13), revenue: 120, orderCount: 1 },
      { hour: hour(14), revenue: 500, orderCount: 1 },
    ];
    expect(revenueUntil(trend, day, new Date(day.start.getTime() + 13.25 * 3_600_000))).toBeCloseTo(130);
    expect(revenueUntil(trend, day, day.end)).toBe(720);
  });
});

describe('cumulativeRevenue', () => {
  it('should sum UTC-hour buckets into the local day and stop at the given moment', () => {
    const day = localDay(new Date(2026, 11, 14, 15, 30));
    const hour = (h: number): string => new Date(day.start.getTime() + h * 3_600_000).toISOString();
    const trend = [
      { hour: new Date(day.start.getTime() - 3_600_000).toISOString(), revenue: 999, orderCount: 1 },
      { hour: hour(1), revenue: 100, orderCount: 1 },
      { hour: hour(3), revenue: 50, orderCount: 1 },
      { hour: hour(16), revenue: 70, orderCount: 1 },
    ];
    const series = cumulativeRevenue(trend, day, new Date(day.start.getTime() + 15.5 * 3_600_000));
    expect(series.points).toHaveLength(16);
    expect(series.points[0]).toBe(0);
    expect(series.points[1]).toBe(100);
    expect(series.points[15]).toBe(150);
  });
});
