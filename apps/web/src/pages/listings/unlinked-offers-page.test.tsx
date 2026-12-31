import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UnlinkedOffer } from '../../features/listings/api/unlinked-offers.types';
import type { BundleProductChoice } from '../../features/bundles';
import type { SessionAdapter } from '../../shared/auth/session-adapter';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { UnlinkedOffersPage } from './unlinked-offers-page';

// The picker has its own tests; here it only has to hand over a product.
vi.mock('../../features/bundles', () => ({
  BundleVariantPicker: ({ onPick }: { onPick: (choice: BundleProductChoice) => void }): ReactElement => (
    <button
      type="button"
      onClick={() => {
        onPick({ variantId: 'ol_variant_1', name: 'T-shirt Fjord', sku: 'FJ-1' } as BundleProductChoice);
      }}
    >
      pick product
    </button>
  ),
}));

const offer = (overrides: Partial<UnlinkedOffer> = {}): UnlinkedOffer => ({
  id: 'row-1',
  connectionId: 'conn-1',
  externalOfferId: '1234567890',
  name: 'T-shirt on Allegro',
  sku: 'FJ-1',
  barcode: null,
  publicationStatus: 'active',
  reason: 'ambiguous_sku',
  firstSeenAt: '2026-12-30T10:00:00.000Z',
  lastSeenAt: '2026-12-30T10:00:00.000Z',
  ...overrides,
});

const viewer = createAuthenticatedSessionAdapter({
  id: 'user_v',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: ['listings:read'],
});

function SearchProbe(): React.ReactElement {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderPage(
  listings: Record<string, unknown>,
  options: { route?: string; sessionAdapter?: SessionAdapter } = {},
): void {
  renderWithProviders(
    <>
      <UnlinkedOffersPage />
      <SearchProbe />
    </>,
    {
      apiClient: createMockApiClient({ listings }),
      route: options.route ?? '/listings/unlinked',
      sessionAdapter: options.sessionAdapter ?? createAuthenticatedSessionAdapter(),
    },
  );
}

describe('UnlinkedOffersPage', () => {
  afterEach(cleanup);

  it('should say why each offer has no product, also for a reason it does not know', async () => {
    renderPage({
      listUnlinkedOffers: vi.fn().mockResolvedValue({
        items: [offer(), offer({ id: 'row-2', externalOfferId: '2', reason: 'from_a_newer_server' })],
        total: 2,
      }),
    });

    expect((await screen.findAllByText('More than one product has this SKU')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('The offer has no product').length).toBeGreaterThan(0);
  });

  it('should link an offer to the picked product and say which orders go on', async () => {
    const linkOffer = vi.fn().mockResolvedValue({ ordersEnqueued: 2 });
    renderPage({
      listUnlinkedOffers: vi.fn().mockResolvedValue({ items: [offer()], total: 1 }),
      linkOffer,
    });
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'Link' }))[0]);
    const dialog = await screen.findByTestId('link-offer-dialog');
    expect(within(dialog).getByRole('button', { name: 'Link offer' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'pick product' }));
    await user.click(within(dialog).getByRole('button', { name: 'Link offer' }));

    expect(linkOffer).toHaveBeenCalledWith({
      connectionId: 'conn-1',
      externalOfferId: '1234567890',
      variantId: 'ol_variant_1',
    });
    expect(
      await screen.findByText('2 orders that waited for this offer are processed again.'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByTestId('link-offer-dialog')).not.toBeInTheDocument();
    });
  });

  it('should keep the dialog open and show why a link was refused', async () => {
    renderPage({
      listUnlinkedOffers: vi.fn().mockResolvedValue({ items: [offer()], total: 1 }),
      linkOffer: vi.fn().mockRejectedValue(new Error('refused')),
    });
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'Link' }))[0]);
    const dialog = await screen.findByTestId('link-offer-dialog');
    await user.click(within(dialog).getByRole('button', { name: 'pick product' }));
    await user.click(within(dialog).getByRole('button', { name: 'Link offer' }));

    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
  });

  it('should show the list without the link action to a viewer', async () => {
    renderPage(
      { listUnlinkedOffers: vi.fn().mockResolvedValue({ items: [offer()], total: 1 }) },
      { sessionAdapter: viewer },
    );

    expect((await screen.findAllByText('T-shirt on Allegro')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Link' })).not.toBeInTheDocument();
  });

  it('should read the filters from the URL and clear them', async () => {
    const listUnlinkedOffers = vi.fn().mockResolvedValue({ items: [], total: 0 });
    renderPage(
      { listUnlinkedOffers },
      { route: '/listings/unlinked?reason=no_match&connectionId=conn-1&ended=true&search=fjord&offset=20' },
    );

    await waitFor(() => {
      expect(listUnlinkedOffers).toHaveBeenCalledWith(
        { reason: 'no_match', connectionId: 'conn-1', includeEnded: true, search: 'fjord' },
        { limit: 20, offset: 20 },
        expect.anything(),
      );
    });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(screen.getByTestId('search')).toBeEmptyDOMElement();
    });
  });

  it('should ignore a reason in the URL that does not exist', async () => {
    const listUnlinkedOffers = vi.fn().mockResolvedValue({ items: [], total: 0 });
    renderPage({ listUnlinkedOffers }, { route: '/listings/unlinked?reason=nonsense' });

    expect(await screen.findByText('All offers have a product')).toBeInTheDocument();
    expect(listUnlinkedOffers).toHaveBeenCalledWith({}, { limit: 20, offset: 0 }, expect.anything());
  });
});
