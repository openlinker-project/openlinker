import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMockApiClient,
  findToastDescription,
  findToastTitle,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import { InsightsPage } from './insights-page';
import { costCoverage } from '../../test/cost-test-fixtures';
import type { Connection } from '../../features/connections/api/connections.types';
import type {
  JobType,
  SyncJob,
  SyncJobGroup,
  SyncJobGroupsResponse,
} from '../../features/sync-jobs/api/sync-jobs.types';

function makeSyncJob(overrides: Partial<SyncJob> = {}): SyncJob {
  return {
    id: 'job_1',
    jobType: 'marketplace.orders.poll',
    connectionId: 'conn_1',
    status: 'succeeded',
    outcome: 'ok',
    attempts: 1,
    maxAttempts: 3,
    nextRunAt: '2026-04-11T00:00:00.000Z',
    lastError: null,
    payloadJson: null,
    idempotencyKey: null,
    lockedAt: null,
    lockedBy: null,
    lastAttemptDurationMs: null,
    deferredTotalMs: null,
    createdAt: '2026-04-11T00:00:00.000Z',
    updatedAt: '2026-04-11T00:00:00.000Z',
    ...overrides,
  };
}

function makeConnection(overrides: Partial<Connection>): Connection {
  return { ...sampleConnection, ...overrides };
}

function makeGroup(overrides: Partial<SyncJobGroup> = {}): SyncJobGroup {
  return {
    connectionId: 'conn_1',
    jobType: 'master.inventory.syncByExternalId' as JobType,
    count: 1,
    latestUpdatedAt: '2026-04-20T10:00:00.000Z',
    representativeJobId: 'rep_1',
    lastError: null,
    ...overrides,
  };
}

function groupsResponse(groups: SyncJobGroup[]): SyncJobGroupsResponse {
  return {
    groups,
    totalGroups: groups.length,
    totalJobs: groups.reduce((sum, g) => sum + g.count, 0),
  };
}

function findCardByLabel(container: HTMLElement, label: string): HTMLElement {
  const labels = Array.from(
    container.querySelectorAll<HTMLElement>('.kpi-card__label-text')
  ).filter((el) => el.textContent === label);
  if (labels.length !== 1) {
    throw new Error(`Expected one .kpi-card__label-text "${label}", found ${labels.length}`);
  }
  const card = labels[0].closest('.kpi-card');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No .kpi-card ancestor for label: ${label}`);
  }
  return card;
}

describe('InsightsPage', () => {
  afterEach(cleanup);

  it('renders the operations overview heading', () => {
    renderWithProviders(<InsightsPage />);
    expect(screen.getByRole('heading', { name: 'Operations overview' })).toBeInTheDocument();
  });

  it('shows real connection count from API', async () => {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          makeConnection({
            id: 'c1',
            name: 'Store A',
            status: 'active',
            platformType: 'prestashop',
          }),
          makeConnection({ id: 'c2', name: 'Store B', status: 'error', platformType: 'allegro' }),
        ]),
      },
    });
    const { container } = renderWithProviders(<InsightsPage />, { apiClient });

    expect(await screen.findByText('1 / 2')).toBeInTheDocument();
    // The name cell is the ConnectionChip itself, which leads with the
    // connection name (the platform slides out on hover).
    const cellText = [...container.querySelectorAll('.conn-health__name')].map(
      (n) => n.textContent ?? ''
    );
    expect(cellText.some((t) => t.includes('Store A'))).toBe(true);
    expect(cellText.some((t) => t.includes('Store B'))).toBe(true);
  });

  it('shows system health services from API', async () => {
    renderWithProviders(<InsightsPage />);

    // PrestaShop is a connected system, not a core service of OpenLinker itself.
    const core = await screen.findByRole('region', { name: 'Core services' });
    expect(within(core).getByText('PostgreSQL')).toBeInTheDocument();
    expect(within(core).getByText('Redis')).toBeInTheDocument();
    expect(within(core).queryByText('PrestaShop')).not.toBeInTheDocument();
    const connected = await screen.findByRole('region', { name: 'Connected systems' });
    expect(within(connected).getAllByText('PrestaShop').length).toBeGreaterThan(0);
  });

  it('lists an infra-bearing connection (e.g. WooCommerce) in the Infrastructure panel (#1619)', async () => {
    const apiClient = createMockApiClient({
      health: {
        getDevStackHealth: vi.fn().mockResolvedValue({
          status: 'ok',
          services: {
            postgres: { status: 'ok' },
            redis: { status: 'ok' },
            prestashop: { status: 'ok' },
            worker: { status: 'ok' },
          },
          connections: [
            {
              connectionId: 'conn-woo-1',
              name: 'My WooCommerce Shop',
              platformType: 'woocommerce',
              status: 'ok',
            },
          ],
          timestamp: '2026-04-06T00:00:00.000Z',
        }),
      },
    });
    const { container } = renderWithProviders(<InsightsPage />, { apiClient });

    // The connected system is the ConnectionChip: it leads with the
    // connection's own name and the platform slides out beside it.
    await waitFor(() => {
      expect(container.querySelector('.sys-health .connection-chip')).not.toBeNull();
    });
    const chipText = [...container.querySelectorAll('.sys-health .connection-chip')].map(
      (n) => n.textContent ?? ''
    );
    expect(chipText.some((t) => t.includes('My WooCommerce Shop'))).toBe(true);
    // Fixed core services still render alongside the connection row.
    const core = screen.getByRole('region', { name: 'Core services' });
    expect(within(core).getByText('PostgreSQL')).toBeInTheDocument();
    expect(within(core).getByText('Redis')).toBeInTheDocument();
    expect(within(core).queryByText('PrestaShop')).not.toBeInTheDocument();
    expect(within(core).getByText('Worker')).toBeInTheDocument();
  });

  it('surfaces an unhealthy infra-bearing connection with its message', async () => {
    const apiClient = createMockApiClient({
      health: {
        getDevStackHealth: vi.fn().mockResolvedValue({
          status: 'degraded',
          services: {
            postgres: { status: 'ok' },
            redis: { status: 'ok' },
            prestashop: { status: 'ok' },
            worker: { status: 'ok' },
          },
          connections: [
            {
              connectionId: 'conn-woo-1',
              name: 'My WooCommerce Shop',
              platformType: 'woocommerce',
              status: 'error',
              message: 'Unauthorized (401)',
            },
          ],
          timestamp: '2026-04-06T00:00:00.000Z',
        }),
      },
    });
    renderWithProviders(<InsightsPage />, { apiClient });

    const message = await screen.findByText('Unauthorized (401)');
    // The message sits under the name in the failing row, not beside a badge (#4016).
    expect(message).toHaveClass('sys-health__message');
    expect(message.closest('.sys-health__row')).toHaveClass('sys-health__row--error');
    expect(screen.getByTestId('system-health-summary')).toHaveTextContent('1 of 5 checks failing.');
  });

  it('lists the core services under System health and the tested shops under Connected systems (#4526)', async () => {
    const apiClient = createMockApiClient({
      health: {
        getDevStackHealth: vi.fn().mockResolvedValue({
          status: 'ok',
          services: {
            postgres: { status: 'ok' },
            redis: { status: 'ok' },
            prestashop: { status: 'ok' },
            worker: { status: 'ok' },
          },
          connections: [
            {
              connectionId: 'conn-woo-1',
              name: 'My WooCommerce Shop',
              platformType: 'woocommerce',
              status: 'ok',
            },
          ],
          timestamp: '2026-04-06T00:00:00.000Z',
        }),
      },
    });
    const { container } = renderWithProviders(<InsightsPage />, { apiClient });

    await waitFor(() => {
      const core = findCardByLabel(container, 'System health');
      expect(within(core).getByText('PostgreSQL, Redis, Worker')).toBeInTheDocument();
      const connected = findCardByLabel(container, 'Connected systems');
      expect(within(connected).getByText('2 / 2')).toBeInTheDocument();
      expect(within(connected).getByText(/My WooCommerce Shop/)).toBeInTheDocument();
      expect(within(connected).getByText(/PrestaShop/)).toBeInTheDocument();
    });
  });

  it('shows error message when a service is degraded', async () => {
    const apiClient = createMockApiClient({
      health: {
        getDevStackHealth: vi.fn().mockResolvedValue({
          status: 'degraded',
          services: {
            postgres: { status: 'ok' },
            redis: { status: 'ok' },
            prestashop: { status: 'error', message: 'Connection refused' },
            worker: { status: 'ok' },
          },
          timestamp: '2026-04-06T00:00:00.000Z',
        }),
      },
    });
    renderWithProviders(<InsightsPage />, { apiClient });

    expect(await screen.findByText('Connection refused')).toBeInTheDocument();
  });

  it('shows loading state while connections are fetching', () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockReturnValue(new Promise(() => {})) },
    });
    renderWithProviders(<InsightsPage />, { apiClient });

    expect(screen.getByRole('heading', { name: 'Loading connections' })).toBeInTheDocument();
  });

  it('shows error state when health check fails', async () => {
    const apiClient = createMockApiClient({
      health: {
        getDevStackHealth: vi.fn().mockRejectedValue(new Error('Health endpoint unreachable')),
      },
    });
    renderWithProviders(<InsightsPage />, { apiClient });

    expect(
      await screen.findByRole('heading', { name: 'Health check failed' }, { timeout: 10000 })
    ).toBeInTheDocument();
  }, 15000);

  it('shows recent sync jobs in a table', async () => {
    const listMock = vi.fn().mockImplementation(() => {
      return Promise.resolve({
        items: [
          makeSyncJob({ id: 'j1', jobType: 'marketplace.orders.poll', status: 'succeeded' }),
          makeSyncJob({ id: 'j2', jobType: 'marketplace.offers.sync', status: 'running' }),
        ],
        total: 2,
        limit: 5,
        offset: 0,
      });
    });
    const apiClient = createMockApiClient({
      syncJobs: { list: listMock },
    });
    renderWithProviders(<InsightsPage />, { apiClient });

    expect(await screen.findByText('marketplace › orders › poll')).toBeInTheDocument();
    expect(screen.getByText('marketplace › offers › sync')).toBeInTheDocument();
  });

  it('shows failed jobs count in metric card', async () => {
    const apiClient = createMockApiClient({
      syncJobs: {
        listGrouped: vi
          .fn()
          .mockResolvedValue(groupsResponse([makeGroup({ count: 1, lastError: 'Timeout' })])),
      },
    });
    renderWithProviders(<InsightsPage />, { apiClient });

    expect(await screen.findByText('1 job needs attention')).toBeInTheDocument();
  });

  it('tints the Failed jobs card red and links to /jobs-logs?status=dead when there are failures', async () => {
    const apiClient = createMockApiClient({
      syncJobs: {
        listGrouped: vi
          .fn()
          .mockResolvedValue(groupsResponse([makeGroup({ count: 3, lastError: 'Timeout' })])),
      },
    });

    const { container } = renderWithProviders(<InsightsPage />, { apiClient });

    await screen.findByText('3 jobs need attention');
    const failedCard = findCardByLabel(container, 'Failed jobs');
    expect(failedCard).toHaveClass('kpi-card--error');
    expect(failedCard).toHaveAttribute('href', '/jobs-logs?status=dead');
  });

  it('keeps the Failed jobs card neutral when there are no failures', async () => {
    const { container } = renderWithProviders(<InsightsPage />);

    await waitFor(() => {
      const failedCard = findCardByLabel(container, 'Failed jobs');
      expect(failedCard).toHaveClass('kpi-card');
    });
    const failedCard = findCardByLabel(container, 'Failed jobs');
    // #4526: every card goes somewhere; with no failures it opens the job list.
    expect(failedCard).toHaveAttribute('href', '/jobs-logs');
    expect(failedCard).not.toHaveClass('kpi-card--error');
    expect(failedCard).not.toHaveClass('kpi-card--success');
  });

  it('tints the Integration health card warning when a connection is in error', async () => {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          makeConnection({
            id: 'c1',
            name: 'Store A',
            status: 'active',
            platformType: 'prestashop',
          }),
          makeConnection({ id: 'c2', name: 'Store B', status: 'error', platformType: 'allegro' }),
        ]),
      },
    });

    const { container } = renderWithProviders(<InsightsPage />, { apiClient });

    await screen.findByText('1 / 2');
    const integrationCard = findCardByLabel(container, 'Integration health');
    expect(integrationCard).toHaveClass('kpi-card--warning');
    const icon = integrationCard.querySelector('.kpi-card__icon');
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows error state when sync jobs fail to load', async () => {
    const apiClient = createMockApiClient({
      syncJobs: {
        list: vi.fn().mockRejectedValue(new Error('Sync API down')),
      },
    });
    renderWithProviders(<InsightsPage />, { apiClient });

    expect(
      await screen.findByRole('heading', { name: 'Unable to load sync jobs' }, { timeout: 5000 })
    ).toBeInTheDocument();
  });

  it('shows empty state when no sync jobs exist', async () => {
    renderWithProviders(<InsightsPage />);

    // Wait for queries to settle, then verify empty states are present
    await waitFor(() => {
      expect(screen.queryAllByText('No sync jobs recorded yet.').length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.queryAllByText('No failed jobs. All clear.').length).toBeGreaterThan(0);
    });
  });

  describe('"What\'s broken right now" triage surface', () => {
    it('calls listGrouped with status=dead (regression guard: grouping happens server-side)', async () => {
      const listGrouped = vi.fn().mockResolvedValue(groupsResponse([]));
      const apiClient = createMockApiClient({ syncJobs: { listGrouped } });
      renderWithProviders(<InsightsPage />, { apiClient });

      await waitFor(() => {
        expect(listGrouped).toHaveBeenCalledWith({ status: 'dead', limit: 100 });
      });
    });

    it('renders one row per server-returned group with count and total', async () => {
      const apiClient = createMockApiClient({
        syncJobs: {
          listGrouped: vi.fn().mockResolvedValue(
            groupsResponse([
              makeGroup({
                connectionId: 'conn_1',
                jobType: 'master.inventory.syncByExternalId' as JobType,
                count: 3,
                lastError: 'FK violation',
              }),
            ])
          ),
        },
      });
      renderWithProviders(<InsightsPage />, { apiClient });

      expect(
        await screen.findByRole('heading', { name: /What’s broken right now/ })
      ).toBeInTheDocument();
      expect(await screen.findByText('master › inventory › syncByExternalId')).toBeInTheDocument();
      expect(screen.getByText('1 unique signature · 3 total failures')).toBeInTheDocument();
    });

    it('renders one group per (connection, jobType) pair sorted by the server', async () => {
      const apiClient = createMockApiClient({
        syncJobs: {
          listGrouped: vi.fn().mockResolvedValue(
            groupsResponse([
              makeGroup({
                connectionId: 'conn_2',
                jobType: 'marketplace.order.sync' as JobType,
                count: 2,
              }),
              makeGroup({
                connectionId: 'conn_1',
                jobType: 'marketplace.orders.poll' as JobType,
                count: 1,
              }),
            ])
          ),
        },
      });
      renderWithProviders(<InsightsPage />, { apiClient });

      expect(await screen.findByText('2 unique signatures · 3 total failures')).toBeInTheDocument();
    });

    it('calls retryGrouped with the group selector when Retry is clicked', async () => {
      const retryGrouped = vi.fn().mockResolvedValue({
        requeuedJobIds: ['rep_1'],
        count: 1,
        skipped: 0,
      });
      const apiClient = createMockApiClient({
        syncJobs: {
          listGrouped: vi.fn().mockResolvedValue(
            groupsResponse([
              makeGroup({
                connectionId: 'conn_1',
                jobType: 'some.failing.job' as JobType,
                count: 1,
              }),
            ])
          ),
          retryGrouped,
        },
      });
      renderWithProviders(<InsightsPage />, { apiClient });

      await screen.findByText('some › failing › job');
      const retryButton = await screen.findByRole('button', {
        name: /Retry - some › failing › job on Main PrestaShop Store/,
      });
      fireEvent.click(retryButton);

      await waitFor(() => {
        expect(retryGrouped).toHaveBeenCalledWith({
          connectionId: 'conn_1',
          jobType: 'some.failing.job',
        });
      });
    });

    it('shows a success toast with the re-queued count', async () => {
      const retryGrouped = vi.fn().mockResolvedValue({
        requeuedJobIds: ['j1', 'j2', 'j3'],
        count: 3,
        skipped: 0,
      });
      const apiClient = createMockApiClient({
        syncJobs: {
          listGrouped: vi.fn().mockResolvedValue(
            groupsResponse([
              makeGroup({
                connectionId: 'conn_1',
                jobType: 'bulk.failing.job' as JobType,
                count: 3,
              }),
            ])
          ),
          retryGrouped,
        },
      });
      renderWithProviders(<InsightsPage />, { apiClient });

      const retryButton = await screen.findByRole('button', {
        name: /Retry - bulk › failing › job on Main PrestaShop Store/,
      });
      fireEvent.click(retryButton);

      expect(await findToastTitle(/Re-queued 3 jobs/i)).toBeInTheDocument();
    });

    it('mentions skipped jobs in the toast when the bulk endpoint skips some', async () => {
      const retryGrouped = vi.fn().mockResolvedValue({
        requeuedJobIds: ['j1'],
        count: 1,
        skipped: 2,
      });
      const apiClient = createMockApiClient({
        syncJobs: {
          listGrouped: vi.fn().mockResolvedValue(
            groupsResponse([
              makeGroup({
                connectionId: 'conn_1',
                jobType: 'partial.retry.job' as JobType,
                count: 3,
              }),
            ])
          ),
          retryGrouped,
        },
      });
      renderWithProviders(<InsightsPage />, { apiClient });

      const retryButton = await screen.findByRole('button', {
        name: /Retry - partial › retry › job on Main PrestaShop Store/,
      });
      fireEvent.click(retryButton);

      expect(await findToastDescription(/skipped 2 already running/i)).toBeInTheDocument();
    });

    it('shows an honest "nothing re-queued" toast when the bulk endpoint returns count=0', async () => {
      // Race case: every candidate flipped out of dead between the dashboard
      // fetch and the retry click. Toast should read as neutral, not success.
      const retryGrouped = vi.fn().mockResolvedValue({
        requeuedJobIds: [],
        count: 0,
        skipped: 3,
      });
      const apiClient = createMockApiClient({
        syncJobs: {
          listGrouped: vi.fn().mockResolvedValue(
            groupsResponse([
              makeGroup({
                connectionId: 'conn_1',
                jobType: 'racy.job' as JobType,
                count: 3,
              }),
            ])
          ),
          retryGrouped,
        },
      });
      renderWithProviders(<InsightsPage />, { apiClient });

      const retryButton = await screen.findByRole('button', {
        name: /Retry - racy › job on Main PrestaShop Store/,
      });
      fireEvent.click(retryButton);

      expect(await findToastTitle(/Nothing re-queued/i)).toBeInTheDocument();
      expect(await findToastDescription(/no dead jobs remain/i)).toBeInTheDocument();
    });
  });

  describe('connection health roll-up', () => {
    it('marks a connection warning even when DB status=active but it has dead jobs', async () => {
      const healthyConn = makeConnection({
        id: 'conn_healthy',
        name: 'Shop A',
        status: 'active',
      });
      const failingConn = makeConnection({
        id: 'conn_failing',
        name: 'Shop B',
        status: 'active',
      });
      const apiClient = createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([healthyConn, failingConn]) },
        syncJobs: {
          listGrouped: vi.fn().mockResolvedValue(
            groupsResponse([
              makeGroup({
                connectionId: 'conn_failing',
                jobType: 'some.job' as JobType,
                count: 2,
              }),
            ])
          ),
        },
      });

      const { container } = renderWithProviders(<InsightsPage />, { apiClient });

      // "Shop B" appears in both the Connection health list and the incidents
      // table's Connection column — just wait for it to land in the DOM.
      await waitFor(() => {
        expect(screen.getAllByText('Shop B').length).toBeGreaterThan(0);
      });
      const integrationCard = findCardByLabel(container, 'Integration health');
      expect(integrationCard).toHaveClass('kpi-card--warning');
      expect(screen.getByText('1 connection with failing jobs')).toBeInTheDocument();
      // The Failed jobs column links the count to the filtered jobs list (#4016).
      const failingJobsLink = screen.getByRole('link', { name: /2 failed jobs on Shop B/ });
      expect(failingJobsLink).toHaveAttribute(
        'href',
        '/jobs-logs?status=dead&connectionId=conn_failing'
      );
    });
  });
});

describe('InsightsPage data to fill in (#3588)', () => {
  afterEach(cleanup);

  it('should list sold variants without a cost with the top-3 share', async () => {
    renderWithProviders(<InsightsPage />, {
      apiClient: createMockApiClient({
        products: {
          getCostCoverage: vi.fn().mockResolvedValue(costCoverage()),
        },
      }),
    });
    const item = await screen.findByTestId('insights-gap-cost-price');
    expect(item).toHaveTextContent('9 variants you sold in the last 30 days have no cost price');
    expect(item).toHaveTextContent('3 of them make up 74% of that.');
    expect(screen.getByTestId('insights-gap-cost-price-open')).toHaveAttribute(
      'href',
      '/products/cost-prices'
    );
  });

  it('should render no panel when nothing sold is missing a cost', async () => {
    renderWithProviders(<InsightsPage />, { apiClient: createMockApiClient() });
    await screen.findByText('Operations overview');
    expect(screen.queryByTestId('insights-setup-gaps')).not.toBeInTheDocument();
  });

  it('should render no panel when margin tracking is off', async () => {
    const getSettings = vi.fn().mockResolvedValue({
      displayCurrency: 'PLN',
      displayCurrencySource: 'default',
      rateBasis: 'current',
      includeBackfilledTaxRatesInNetSales: false,
      netGrossBasis: 'gross',
      trackMargin: false,
      updatedAt: null,
      updatedByUserId: null,
    });
    renderWithProviders(<InsightsPage />, {
      apiClient: createMockApiClient({
        products: { getCostCoverage: vi.fn().mockResolvedValue(costCoverage()) },
        analyticsSettings: { getSettings },
      }),
    });
    await screen.findByText('Operations overview');
    await waitFor(() => {
      expect(getSettings).toHaveBeenCalled();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByTestId('insights-setup-gaps')).not.toBeInTheDocument();
  });
});
