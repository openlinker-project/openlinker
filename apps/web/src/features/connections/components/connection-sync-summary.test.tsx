/**
 * ConnectionSyncSummary tests (#4451)
 *
 * @module features/connections/components
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import type { Connection, ConnectionStatus } from '../api/connections.types';
import { ConnectionSyncSummary } from './connection-sync-summary';

vi.mock('../hooks/use-connection-sync-status-query', () => ({
  useConnectionSyncStatusQuery: () => ({ data: { lastSucceededAt: null, orderImport: null } }),
}));
vi.mock('../hooks/use-catalog-trust-query', () => ({
  useCatalogTrustQuery: () => ({ data: undefined }),
}));

function renderSummary(status: ConnectionStatus): void {
  const connection: Connection = {
    id: 'conn_1',
    name: 'Shop',
    platformType: 'shoper',
    status,
    config: {},
    credentialsBacked: true,
    enabledCapabilities: ['OrderSource'],
    supportedCapabilities: ['OrderSource'],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
  renderWithProviders(<ConnectionSyncSummary connection={connection} onOpenActions={vi.fn()} />);
}

afterEach(() => {
  cleanup();
});

describe('ConnectionSyncSummary', () => {
  it.each<ConnectionStatus>(['disabled', 'archived'])('should say Paused when the connection is %s', (status) => {
    renderSummary(status);

    expect(screen.getAllByText('Paused').length).toBeGreaterThan(0);
  });

  it.each<ConnectionStatus>(['error', 'needs_reauth'])(
    'should keep showing the last times when the connection is %s',
    (status) => {
      renderSummary(status);

      expect(screen.queryByText('Paused')).not.toBeInTheDocument();
      expect(screen.getAllByText('Not yet').length).toBeGreaterThan(0);
    },
  );
});
