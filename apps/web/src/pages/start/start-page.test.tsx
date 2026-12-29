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
    customers: { count: vi.fn().mockResolvedValue({ total: 3 }), ...overrides.customers },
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
    syncJobs: {
      list: vi.fn().mockResolvedValue({
        items: [{ id: 'job-1', status: 'dead', lastError: 'Shoper rate limit (429)', updatedAt: new Date().toISOString() }],
        total: 3,
        limit: 1,
        offset: 0,
      }),
    },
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
    // Nothing broken: the connections card is not there at all, and nothing says "Working".
    expect(screen.queryByRole('link', { name: 'Connections and sync' })).not.toBeInTheDocument();
    expect(screen.queryByText('Working')).not.toBeInTheDocument();
    for (const gone of ['Sales', 'Catalogue and offers', 'Automations']) {
      expect(screen.queryByRole('link', { name: gone })).not.toBeInTheDocument();
    }
  });

  it('should list only broken connections, each with a cross that explains it', async () => {
    const list = vi.fn().mockResolvedValue([
      { ...sampleConnection, id: 'conn-1', name: 'Sklep główny', platformType: 'allegro', status: 'needs_reauth', enabledCapabilities: ['OrderSource'] },
      { ...sampleConnection, id: 'conn-2', name: 'Magazyn', platformType: 'prestashop' },
      { ...sampleConnection, id: 'conn-3', name: 'Kurier', platformType: 'inpost', status: 'disabled' },
      { ...sampleConnection, id: 'conn-4', name: 'Stary sklep', platformType: 'prestashop', status: 'archived' },
      { ...sampleConnection, id: 'conn-5', name: 'Sklep Erli', platformType: 'erli', status: 'error', enabledCapabilities: [] },
    ]);
    renderWithProviders(<StartPage />, {
      apiClient: client({ connections: { list } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const tile = (await screen.findByRole('link', { name: 'Connections and sync' })).closest('section');
    if (!tile) throw new Error('connections tile missing');
    for (const healthy of ['Magazyn', 'Kurier', 'Stary sklep']) expect(within(tile).queryByText(healthy)).not.toBeInTheDocument();
    // No dead jobs: no background-jobs row either.
    expect(within(tile).queryByText('Background jobs')).not.toBeInTheDocument();
    expect(within(tile).getAllByRole('link', { name: 'Sign in again' }).map((l) => l.getAttribute('href'))).toEqual([
      '/connections/conn-1',
      '/connections/conn-5',
    ]);

    await userEvent.hover(within(tile).getByRole('button', { name: 'Not working: Sklep główny: needs signing in' }));
    expect(await screen.findByText('The platform rejects the sign-in details')).toBeInTheDocument();
    expect(screen.getByText('New orders from Sklep główny are not coming in')).toBeInTheDocument();
    // The trust read has an import time for conn-1, so the last order is named.
    expect(screen.getByText('Last order')).toBeInTheDocument();

    expect(within(tile).getByRole('button', { name: 'Not working: Sklep Erli: connection error' })).toBeInTheDocument();
    expect(await screen.findByText(/, as of .+\. 2 things to do, 2 urgent\./)).toBeInTheDocument();
  });

  it('should show the background-jobs row with its latest error only when jobs died', async () => {
    renderWithProviders(<StartPage />, { apiClient: client(busyOverrides()), sessionAdapter: createAuthenticatedSessionAdapter() });

    const check = await screen.findByRole('link', { name: 'Check 3' });
    await userEvent.hover(screen.getByRole('button', { name: 'Not working: 3 background jobs did not pass' }));
    expect(await screen.findByText('Shoper rate limit (429)')).toBeInTheDocument();
    expect(check).toHaveAttribute('href', '/jobs-logs?status=dead');
  });

  it('should show a retry in the connections card when its read fails', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({ connections: { list: vi.fn().mockRejectedValue(new ApiError('boom', 500, null)) } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const tile = (await screen.findByRole('link', { name: 'Connections and sync' })).closest('section');
    if (!tile) throw new Error('connections tile missing');
    expect(await within(tile).findByText('Could not load this.')).toBeInTheDocument();
    expect(within(tile).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('should show three guides from the Help page and link to all of help', async () => {
    renderWithProviders(<StartPage />, { apiClient: client(), sessionAdapter: createAuthenticatedSessionAdapter() });

    const help = (await screen.findByRole('link', { name: 'Help' })).closest('section');
    if (!help) throw new Error('help card missing');
    expect(within(help).getByRole('link', { name: 'All help' })).toHaveAttribute('href', '/help');
    expect(within(help).getAllByRole('article')).toHaveLength(3);
    expect(within(help).getAllByRole('button', { name: 'Open the guide' })).toHaveLength(3);
  });

  it('should recover on retry and keep focus in the card', async () => {
    const pipelineSummary = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('boom', 500, null))
      .mockResolvedValue({ new: 1, toPack: 0, packed: 0, shipped: 0, delivered: 0, failed: 0, dueToday: 0 });
    renderWithProviders(<StartPage />, {
      apiClient: client({ orders: { pipelineSummary } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const orders = (await screen.findByRole('link', { name: "Today's orders" })).closest('section');
    if (!orders) throw new Error('orders tile missing');
    await userEvent.click(await within(orders).findByRole('button', { name: 'Try again' }));
    // The retry button unmounts; focus stays in the card on its heading link.
    expect(within(orders).getByRole('link', { name: "Today's orders" })).toHaveFocus();
    expect(await within(orders).findByText(/1 order by/)).toBeInTheDocument();
  });

  it('should show a 403 as a fact about the role, with no retry', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({ orders: { pipelineSummary: vi.fn().mockRejectedValue(new ApiError('no', 403, null)) } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const orders = (await screen.findByRole('link', { name: "Today's orders" })).closest('section');
    if (!orders) throw new Error('orders tile missing');
    expect(await within(orders).findByText('Your role cannot see this.')).toBeInTheDocument();
    expect(within(orders).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('should show a retry and no zero when the orders read fails, and keep the summary to the date', async () => {
    const apiClient = client({
      orders: { pipelineSummary: vi.fn().mockRejectedValue(new ApiError('boom', 500, null)) },
    } as Overrides);
    renderWithProviders(<StartPage />, { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() });

    const orders = (await screen.findByRole('link', { name: "Today's orders" })).closest('section');
    if (!orders) throw new Error('orders tile missing');
    expect(await within(orders).findByText('Could not load this.')).toBeInTheDocument();
    expect(within(orders).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(orders).queryByText(/^0$/)).not.toBeInTheDocument();
    expect(within(orders).queryByText(/orders? by/)).not.toBeInTheDocument();
    // Every other read answered, but "nothing is waiting" from a failed read would be false.
    await waitFor(() => expect(apiClient.syncJobs.list).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByText(/Nothing is waiting|\d+ things? to do/)).not.toBeInTheDocument();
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
  });

  it('should put the four first steps above the orders on a new install', async () => {
    renderWithProviders(<StartPage />, {
      apiClient: client({ connections: { list: vi.fn().mockResolvedValue([]) } } as Overrides),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByRole('heading', { name: 'Not sure where to start?' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').filter((li) => li.classList.contains('start-step'))).toHaveLength(4);
    expect(screen.getByRole('link', { name: 'Connect a shop' })).toHaveAttribute('href', '/adapters');
    expect(screen.getByRole('link', { name: 'Connect a shop' })).toHaveClass('button--primary');
    expect(screen.getByRole('link', { name: 'Add a carrier' })).toHaveClass('button--secondary');
    expect(screen.getByRole('link', { name: 'Set up' })).toHaveAttribute('href', '/settings/sales-documents');
    expect(screen.queryByText('Create an account')).not.toBeInTheDocument();
    expect(screen.getByText(/4 steps left before the first order/)).toBeInTheDocument();
    // The rest of Start still renders below; nothing is broken, so no connections card.
    expect(await screen.findByRole('link', { name: "Today's orders" })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Help' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Connections and sync' })).not.toBeInTheDocument();
  });

  it('should hide write buttons from a viewer', async () => {
    const viewerPermissions = PermissionValues.filter((p) => p.endsWith(':read'));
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
    return apiClient;
  }

  it('should send the local day, not the UTC day, to the pipeline read', async () => {
    const apiClient = await windowsAt('2026-12-14T09:00:00Z');
    expect(apiClient.orders.pipelineSummary).toHaveBeenCalledWith({
      from: '2026-12-13T23:00:00.000Z',
      to: '2026-12-14T23:00:00.000Z',
    });
  });

  it('should send a 23-hour window on the spring clock change', async () => {
    const apiClient = await windowsAt('2026-03-29T10:00:00Z');
    expect(apiClient.orders.pipelineSummary).toHaveBeenCalledWith({
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T22:00:00.000Z',
    });
  });
});
