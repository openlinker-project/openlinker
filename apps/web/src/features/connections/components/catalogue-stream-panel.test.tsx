/**
 * CatalogueStreamPanel tests (#4710)
 *
 * @module features/connections/components
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastTitle,
  renderWithProviders,
} from '../../../test/test-utils';
import type { CatalogueStreamOverview } from '../api/connections.types';
import { CatalogueStreamPanel } from './catalogue-stream-panel';

const ON: CatalogueStreamOverview = {
  enabled: true,
  status: 'published',
  blocker: null,
  counts: { total: 1200, sent: 1100, waiting: 98, refused: 2 },
  refusals: [
    {
      productId: 'ol_product_1',
      variantId: 'ol_variant_1',
      productName: 'Fjord T-shirt',
      sku: 'FJ-1',
      errors: [
        { field: 'price.amount', code: 'REQUIRED', message: 'provide input.price explicitly' },
        { field: null, code: 'woocommerce_rest_error', message: 'The shop said no' },
      ],
      refusedAt: '2026-12-29T10:00:00.000Z',
    },
  ],
};

function renderPanel(overview: CatalogueStreamOverview): {
  resend: ReturnType<typeof vi.fn>;
  container: HTMLElement;
} {
  const resend = vi.fn().mockResolvedValue({ marked: 2 });
  const { container } = renderWithProviders(<CatalogueStreamPanel connectionId="conn_1" />, {
    sessionAdapter: createAuthenticatedSessionAdapter(),
    apiClient: createMockApiClient({
      connections: {
        getCatalogueStream: vi.fn().mockResolvedValue(overview),
        resendRefusedCatalogueProducts: resend,
      },
    }),
  });
  return { resend, container };
}

describe('CatalogueStreamPanel', () => {
  afterEach(cleanup);

  it('should show the counts and why a product did not go through', async () => {
    renderPanel(ON);

    expect(await screen.findByText('1,100')).toBeInTheDocument();
    expect(screen.getByText('98')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Fjord T-shirt' })).toHaveAttribute(
      'href',
      '/products/ol_product_1',
    );
    expect(
      screen.getByText('The product has no price in the catalog. Add one there.'),
    ).toBeInTheDocument();
    expect(screen.getByText('The shop said no')).toBeInTheDocument();
    expect(screen.getByText('Only the newest one is shown.')).toBeInTheDocument();
  });

  it('should send the refused products again', async () => {
    const { resend } = renderPanel(ON);

    fireEvent.click(await screen.findByRole('button', { name: 'Send again' }));

    expect(await findToastTitle('2 variants will be sent again')).toBeInTheDocument();
    expect(resend).toHaveBeenCalledExactlyOnceWith('conn_1');
  });

  it('should point to the settings while it is off', async () => {
    renderPanel({ ...ON, enabled: false });

    expect(
      await screen.findByRole('link', { name: 'Turn on automatic publishing' }),
    ).toHaveAttribute('href', '/connections/conn_1/edit');
    expect(screen.queryByText('Fjord T-shirt')).not.toBeInTheDocument();
  });

  it('should say that nothing is sent without a linked catalog', async () => {
    renderPanel({ ...ON, blocker: 'no-master-catalogue' });

    expect(await screen.findByRole('link', { name: 'Choose a catalog' })).toBeInTheDocument();
  });

  it('should render nothing for a shop that cannot follow a catalog', async () => {
    renderPanel({ ...ON, blocker: 'shop-not-supported' });

    await waitFor(() =>
      expect(screen.queryByTestId('catalogue-stream-panel')).not.toBeInTheDocument(),
    );
  });
});
