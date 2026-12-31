/**
 * ShopProductLinksNotifier tests (#4729)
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
import { ShopProductLinksNotifier } from './shop-product-links-notifier';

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
  const listShopProductLinksAttention = vi.fn().mockResolvedValue(attention);
  renderWithProviders(
    <ReleaseCenterProvider>
      <ShopProductLinksNotifier />
      <Messages />
    </ReleaseCenterProvider>,
    {
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({ connections: { listShopProductLinksAttention } }),
    }
  );
  return listShopProductLinksAttention;
}

describe('ShopProductLinksNotifier', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it('should say that a check found pairs, with a way to approve them', async () => {
    renderNotifier([
      { connectionId: 'conn_1', connectionName: 'Shop A', checkId: 'check_1', suggested: 3 },
    ]);

    expect(
      await screen.findByText(
        /^Products in Shop A are ready to link \| 3 products .* \| \/connections\/conn_1\?tab=products$/
      )
    ).toBeInTheDocument();
  });

  it('should say nothing when no pair waits', async () => {
    const read = renderNotifier([]);

    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });
});
