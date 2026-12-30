import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { ConnectionDiagnosticsPanel } from './ConnectionDiagnosticsPanel';

const diagnostics = {
  connectionId: 'conn_1',
  connectionName: 'Test',
  connectionStatus: 'active',
  lastSucceededAt: null,
  lastFailedAt: null,
  recentErrors: [],
  recentJobs: [],
};

describe('ConnectionDiagnosticsPanel', () => {
  afterEach(cleanup);

  it('shows loading state while fetching diagnostics', () => {
    const apiClient = createMockApiClient({
      connections: { getDiagnostics: vi.fn().mockReturnValue(new Promise(() => {})) },
    });
    renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

    expect(screen.getByRole('heading', { name: 'Loading diagnostics' })).toBeInTheDocument();
  });

  it('shows error state when diagnostics fetch fails', async () => {
    const apiClient = createMockApiClient({
      connections: { getDiagnostics: vi.fn().mockRejectedValue(new Error('Failed')) },
    });
    renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

    expect(await screen.findByRole('heading', { name: 'Unable to load diagnostics' })).toBeInTheDocument();
  });

  it('displays diagnostics data when loaded', async () => {
    const apiClient = createMockApiClient({
      connections: {
        getDiagnostics: vi.fn().mockResolvedValue({
          ...diagnostics,
          lastSucceededAt: '2026-01-15T10:00:00.000Z',
          lastFailedAt: null,
        }),
      },
    });
    renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

    expect(await screen.findByText('Last succeeded')).toBeInTheDocument();
    expect(screen.getByText('Never')).toBeInTheDocument(); // lastFailedAt is null
  });

  it('shows a repeated error once with a count and keeps the full text behind a disclosure (#4451)', async () => {
    const apiClient = createMockApiClient({
      connections: {
        getDiagnostics: vi.fn().mockResolvedValue({
          ...diagnostics,
          recentErrors: ['HTTP 401 Unauthorized', 'HTTP 401 Unauthorized', 'Timeout'],
          recentJobs: [
            {
              id: 'job_1',
              jobType: 'marketplace.orders.poll',
              status: 'dead',
              attempts: 3,
              lastError: null,
              createdAt: '2026-01-15T10:00:00.000Z',
              updatedAt: '2026-01-15T10:00:00.000Z',
            },
          ],
        }),
      },
    });
    renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

    expect(await screen.findByText('repeated 2 times')).toBeInTheDocument();
    expect(screen.getByText("The platform's response")).toBeInTheDocument();
    expect(screen.getByTitle('marketplace.orders.poll')).not.toHaveTextContent('marketplace.orders.poll');
  });

  it('should group errors naming the same missing permission and name the area when products differ (#4459)', async () => {
    const apiClient = createMockApiClient({
      connections: {
        getDiagnostics: vi.fn().mockResolvedValue({
          ...diagnostics,
          recentErrors: [
            'Master product sync failed (externalId: 21): Missing permission: countries (countries:GET). error 26',
            'Master product sync failed (externalId: 22): Missing permission: countries (countries:GET). error 26',
          ],
        }),
      },
    });
    renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

    expect(await screen.findByText('Missing permission: countries')).toBeInTheDocument();
    expect(screen.getAllByText('Missing permission: countries')).toHaveLength(1);
    expect(screen.getByText('repeated 2 times')).toBeInTheDocument();
  });

  // #3179 — a null timestamp means two different things, and only one of them
  // is a claim about the operator's data.
  describe('unreadable sources', () => {
    it('renders "Never" only when every source was actually read', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi
            .fn()
            .mockResolvedValue({ ...diagnostics, unreadableSources: [] }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      expect(await screen.findByText('Last succeeded')).toBeInTheDocument();
      expect(screen.getAllByText('Never')).toHaveLength(2);
      expect(screen.queryByText(/could not be checked/i)).not.toBeInTheDocument();
    });

    it('renders "Unknown" instead of "Never" while a source could not be read', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            ...diagnostics,
            unreadableSources: ['fiscalRegistrations'],
          }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      expect(await screen.findByText('Last succeeded')).toBeInTheDocument();
      expect(screen.getAllByText('Unknown')).toHaveLength(2);
      expect(screen.queryByText('Never')).not.toBeInTheDocument();
    });

    it('names every unreadable source in visible text, not a title attribute', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            ...diagnostics,
            unreadableSources: ['fiscalRegistrations', 'invoices'],
          }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      expect(await screen.findByText('Some activity could not be checked')).toBeInTheDocument();
      expect(screen.getByText(/fiscal receipts and invoices/)).toBeInTheDocument();
    });

    it('keeps a real timestamp visible while warning the answer may be incomplete', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            ...diagnostics,
            lastSucceededAt: '2026-01-15T10:00:00.000Z',
            unreadableSources: ['invoices'],
          }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      expect(await screen.findByText('Some activity could not be checked')).toBeInTheDocument();
      // The observation is real, so it stays; only the null half reads Unknown.
      expect(screen.getAllByText('Unknown')).toHaveLength(1);
    });

    it('treats an absent unreadableSources (pre-#3179 API) as nothing to report', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue(diagnostics),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      expect(await screen.findByText('Last succeeded')).toBeInTheDocument();
      expect(screen.getAllByText('Never')).toHaveLength(2);
      expect(screen.queryByText(/could not be checked/i)).not.toBeInTheDocument();
    });
  });

  it('should show the queue as a tile and say what to do about a token error (#4451)', async () => {
    const apiClient = createMockApiClient({
      connections: {
        getDiagnostics: vi.fn().mockResolvedValue({
          ...diagnostics,
          recentErrors: ['Shoper API returned HTTP 401: Provided access token is invalid'],
        }),
        getSyncStatus: vi.fn().mockResolvedValue({ queuedCount: 2, runningCount: 1, deferredCount: 0, alerting: false }),
      },
    });
    renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

    expect(await screen.findByText('3 jobs waiting')).toBeInTheDocument();
    expect(screen.getByText(/The platform rejected the stored credentials/)).toBeInTheDocument();
  });

  describe('failures a later run fixed (#4530)', () => {
    const AUTH = 'master.product.syncAll failed: Shoper API returned HTTP 401: unauthorized_client';
    const job = (over: Record<string, unknown>): Record<string, unknown> => ({
      id: 'j',
      jobType: 'master.product.syncAll',
      status: 'succeeded',
      attempts: 0,
      createdAt: '2026-12-07T21:58:00.000Z',
      updatedAt: '2026-12-07T21:58:00.000Z',
      lastError: null,
      supersededAt: null,
      ...over,
    });

    it('should show no open failure, no errors card and a green row when a later run fixed it', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            ...diagnostics,
            lastSucceededAt: '2026-12-09T12:19:00.000Z',
            lastFailedAt: null,
            lastSupersededFailureAt: '2026-12-07T21:58:00.000Z',
            recentJobs: [
              job({ id: 'ok', updatedAt: '2026-12-09T12:19:00.000Z' }),
              job({ id: 'dead', status: 'dead', lastError: AUTH, supersededAt: '2026-12-09T12:19:00.000Z' }),
            ],
          }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      expect(await screen.findByText('None open')).toBeInTheDocument();
      expect(screen.getByText(/^Last error /)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Recent errors' })).not.toBeInTheDocument();
      const table = screen.getByRole('table', { name: 'Recent sync jobs' });
      expect(within(table).getAllByText('Succeeded')).toHaveLength(2);
      expect(within(table).queryByText('Failed')).not.toBeInTheDocument();
      // The raw text is behind the popover, the cell shows the cause.
      expect(within(table).getByText('The platform rejects the sign-in details')).toHaveClass('connection-job-error__title--muted');
    });

    it('should not show a run that ended without doing its work as succeeded', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            ...diagnostics,
            lastFailedAt: '2026-12-07T21:58:00.000Z',
            recentJobs: [job({ jobType: 'marketplace.orders.poll', outcome: 'business_failure' })],
          }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      const table = await screen.findByRole('table', { name: 'Recent sync jobs' });
      expect(within(table).getByText('Did not complete')).toBeInTheDocument();
      expect(within(table).queryByText('Succeeded')).not.toBeInTheDocument();
    });

    it('should keep an open failure red with its own status', async () => {
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            ...diagnostics,
            lastFailedAt: '2026-12-09T12:19:00.000Z',
            recentErrors: [AUTH],
            recentJobs: [job({ status: 'dead', lastError: AUTH })],
          }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      const table = await screen.findByRole('table', { name: 'Recent sync jobs' });
      expect(within(table).getByText('Failed')).toBeInTheDocument();
      expect(screen.queryByText('None open')).not.toBeInTheDocument();
      expect(within(table).getByText('The platform rejects the sign-in details')).not.toHaveClass(
        'connection-job-error__title--muted',
      );
    });

    it('should open the error details popover from the error icon', async () => {
      const user = userEvent.setup();
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            ...diagnostics,
            lastFailedAt: '2026-12-09T12:19:00.000Z',
            recentErrors: [AUTH],
            recentJobs: [job({ status: 'dead', lastError: AUTH, attempts: 3 })],
          }),
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      await user.click(await screen.findByRole('button', { name: /^Error details: / }));

      expect(await screen.findByText('No newer run of this job has succeeded yet.')).toBeInTheDocument();
      expect(screen.getAllByText(AUTH).length).toBeGreaterThan(0);
      expect(screen.getByText('master.product.syncAll', { selector: 'code' })).toBeInTheDocument();
    });

    it('should load nothing until opened, then list the job history with its count and filter it by result', async () => {
      const user = userEvent.setup();
      const getJobHistory = vi.fn().mockImplementation((_id: string, params: { result: string }) =>
        Promise.resolve({
          items: params.result === 'error' ? [job({ id: 'e', status: 'dead', lastError: AUTH })] : [job({ id: 'a' })],
          total: params.result === 'error' ? 1 : 12,
          windowTotal: 12,
          errorTotal: 1,
          jobTypes: ['master.product.syncAll'],
          since: '2026-12-02T12:00:00.000Z',
        }),
      );
      const apiClient = createMockApiClient({
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({ ...diagnostics, recentJobs: [job({ id: 'r' })] }),
          getJobHistory,
        },
      });
      renderWithProviders(<ConnectionDiagnosticsPanel connectionId="conn_1" />, { apiClient });

      const summary = (await screen.findByText('Job history from the last 7 days')).closest('button')!;
      // A closed section costs no request.
      expect(getJobHistory).not.toHaveBeenCalled();

      await user.click(summary);
      expect(await within(summary).findByText('12')).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Show older (11)' })).toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: /With error/ }));
      expect(getJobHistory).toHaveBeenCalledWith('conn_1', expect.objectContaining({ result: 'error', offset: 0 }));
    });
  });
});
