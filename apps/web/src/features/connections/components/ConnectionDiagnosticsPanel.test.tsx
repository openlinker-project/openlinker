import { cleanup, screen } from '@testing-library/react';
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
});
