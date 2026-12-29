/**
 * PackingRulesPage (#4387, 4.1)
 *
 * The oldest OMS connection is the default; `?connection=` picks another.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Connection } from '../../features/connections';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { PackingRulesPage } from './packing-rules-page';

function oms(id: string, name: string, createdAt: string): Connection {
  return { id, name, platformType: 'openlinker', status: 'active', config: {}, createdAt, updatedAt: createdAt } as unknown as Connection;
}

function clientWith(connections: Connection[]) {
  const apiClient = createMockApiClient();
  (apiClient.connections.list as unknown as { mockResolvedValue: (v: unknown) => void }).mockResolvedValue(connections);
  return apiClient;
}

const OLD = oms('old', 'Old OMS', '2026-01-01T00:00:00Z');
const NEW = oms('new', 'New OMS', '2026-06-01T00:00:00Z');

describe('PackingRulesPage', () => {
  it('should open on the oldest OMS connection', async () => {
    renderWithProviders(<PackingRulesPage />, {
      apiClient: clientWith([NEW, OLD]),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByRole('combobox', { name: 'OMS connection' })).toHaveValue('old');
  });

  it('should honour ?connection= when it names an OMS connection', async () => {
    renderWithProviders(<PackingRulesPage />, {
      apiClient: clientWith([NEW, OLD]),
      sessionAdapter: createAuthenticatedSessionAdapter(),
      route: '/settings/packing/rules?connection=new',
    });

    expect(await screen.findByRole('combobox', { name: 'OMS connection' })).toHaveValue('new');
  });

  it('should say so and link to the setup when there is no OMS connection', async () => {
    renderWithProviders(<PackingRulesPage />, {
      apiClient: clientWith([]),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByText('Packing in OpenLinker is not turned on yet')).toBeInTheDocument();
  });
});
