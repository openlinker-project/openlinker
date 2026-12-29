/**
 * CatalogueStreamNotifier tests (#4710)
 *
 * @module app
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReleaseCenterProvider, useReleaseCenterView } from '../features/release-center';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../test/test-utils';
import { CatalogueStreamNotifier } from './catalogue-stream-notifier';

function Messages(): React.ReactElement {
  const messages = useReleaseCenterView()?.messages ?? [];
  return (
    <ul>
      {messages.map(({ itemKey, title, body, action }) => (
        <li key={itemKey}>{[title, body, action?.to].join(' | ')}</li>
      ))}
    </ul>
  );
}

function renderNotifier(attention: unknown[]): ReturnType<typeof vi.fn> {
  const listCatalogueStreamAttention = vi.fn().mockResolvedValue(attention);
  renderWithProviders(
    <ReleaseCenterProvider>
      <CatalogueStreamNotifier />
      <Messages />
    </ReleaseCenterProvider>,
    {
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({ connections: { listCatalogueStreamAttention } }),
    },
  );
  return listCatalogueStreamAttention;
}

describe('CatalogueStreamNotifier', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it('should put one message per shop in the bell, with a way to the reasons', async () => {
    renderNotifier([
      {
        connectionId: 'conn_1',
        connectionName: 'Shop A',
        refused: 3,
        lastRefusedAt: '2026-12-29T10:00:00.000Z',
      },
    ]);

    expect(
      await screen.findByText(
        /^Some products did not reach Shop A \| 3 product variants .* \| \/connections\/conn_1\?tab=health$/,
      ),
    ).toBeInTheDocument();
  });

  it('should say nothing when no shop refused anything', async () => {
    const read = renderNotifier([]);

    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });
});
