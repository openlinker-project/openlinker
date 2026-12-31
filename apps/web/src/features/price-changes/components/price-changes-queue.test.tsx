import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastDescription,
  findToastTitle,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { mockMobileViewport } from '../../../test/viewport';
import { ApiError } from '../../../shared/api/api-error';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { PriceChangeItem } from '../api/price-changes.types';
import { PriceChangesQueue } from './price-changes-queue';

afterEach(cleanup);

const VERSION = '2026-09-10T10:00:00.000Z';
const user = (role: SessionUser['role'], permissions: SessionUser['permissions']): SessionUser => ({
  id: role,
  username: role,
  email: `${role}@example.com`,
  role,
  permissions,
});
const OPERATOR = user('operator', ['listings:read', 'listings:write']);
const VIEWER = user('viewer', ['listings:read']);

function item(overrides: Partial<PriceChangeItem> = {}): PriceChangeItem {
  return {
    id: 'ep-1',
    productVariantId: 'v1',
    productName: 'Office chair',
    variantLabel: 'Graphite',
    sku: 'CHAIR',
    sourceConnectionId: 'src-1',
    sourceLabel: 'Main shop',
    sourceOldAmount: 350,
    sourceNewAmount: 327,
    sourceCurrency: 'PLN',
    destinationConnectionId: 'dest-1',
    destinationLabel: 'Allegro',
    destinationCurrency: 'PLN',
    computedOldAmount: 427,
    computedNewAmount: 399,
    deltaPct: -6.5,
    isSteep: false,
    ruleSummary: { type: 'margin', percent: 22, rounding: 'endingIn99' },
    blockReason: null,
    cause: null,
    needsRefresh: false,
    publishing: false,
    version: VERSION,
    manualPriceOverride: null,
    resolution: null,
    resolvedAt: null,
    resolvedByUserId: null,
    detectedAt: VERSION,
    ...overrides,
  };
}

const SECOND = item({ id: 'ep-2', destinationConnectionId: 'dest-2', destinationLabel: 'Erli' });

interface Options {
  session?: SessionUser;
  demoMode?: boolean;
  route?: string;
  priceChanges?: Record<string, Mock>;
  pricingSync?: Record<string, Mock>;
  page?: Record<string, unknown>;
}

function renderQueue(items: PriceChangeItem[], options: Options = {}): { list: Mock } {
  const list = vi
    .fn()
    .mockResolvedValue({ items, hiddenStaleCount: 0, total: items.length, ...options.page });
  renderWithProviders(<PriceChangesQueue />, {
    route: options.route,
    sessionAdapter: createAuthenticatedSessionAdapter(options.session),
    apiClient: createMockApiClient({
      priceChanges: { list, ...options.priceChanges } as never,
      ...(options.pricingSync ? { pricingSync: options.pricingSync as never } : {}),
      connections: {
        list: vi.fn().mockResolvedValue([
          { ...sampleConnection, id: 'dest-1', name: 'Allegro', enabledCapabilities: ['OfferManager'] },
        ]),
      },
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode: options.demoMode ?? false }) },
    }),
  });
  return { list };
}

async function openMenu(name: string | RegExp): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name }));
}

describe('PriceChangesQueue', () => {
  it('should name a product once and put its channels beside it', async () => {
    renderQueue([item(), item({ id: 'x', productVariantId: 'v2', productName: 'Desk' }), SECOND]);

    expect(await screen.findAllByRole('rowheader')).toHaveLength(2);
    const product = screen.getByRole('rowheader', { name: /Office chair, Graphite/ });
    expect(product).toHaveAttribute('rowspan', '2');
    expect(product).toHaveTextContent(/In the shop 350.00 → PLN\s327.00/);
  });

  it('should show the change of the price in the row, also one typed by hand', async () => {
    renderQueue([
      item({ computedOldAmount: 383.99, computedNewAmount: 427.99, deltaPct: 11.5 }),
      item({ id: 'b', computedOldAmount: 100, manualPriceOverride: 80, deltaPct: 50, publishing: true }),
    ]);
    const [first, second] = await screen.findAllByTestId('price-change-row');
    expect(first).toHaveTextContent('+11%');
    expect(second).toHaveTextContent('-20%');
  });

  it('should show only the new shop price when the old one is unknown', async () => {
    renderQueue([item({ sourceOldAmount: null })]);
    const source = await screen.findByTestId('row-source');
    expect(source).toHaveTextContent('327.00');
    expect(source).not.toHaveTextContent('→');
  });

  it('should publish one price after a confirmation, with the version that was shown', async () => {
    const accept = vi.fn().mockResolvedValue({ optInApplied: false });
    renderQueue([item()], { priceChanges: { accept } });

    await userEvent.click(await screen.findByTestId('row-accept'));
    const dialog = await screen.findByTestId('dialog-single-accept');
    expect(dialog).toHaveTextContent('Publish the price in Allegro?');
    expect(accept).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));

    await waitFor(() => {
      expect(accept).toHaveBeenCalledWith('ep-1', { expectedVersion: VERSION, optInAutomatic: false });
    });
    expect(await findToastDescription('Publishing the price.')).toBeInTheDocument();
  });

  it('should explain a stale version in plain words', async () => {
    const accept = vi
      .fn()
      .mockRejectedValue(new ApiError('expected version …', 409, { code: 'PRICE_CHANGE_STALE' }));
    renderQueue([item()], { priceChanges: { accept } });

    await userEvent.click(await screen.findByTestId('row-accept'));
    const dialog = await screen.findByTestId('dialog-single-accept');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));

    expect(await findToastDescription(/changed again while you were reviewing/)).toBeInTheDocument();
    expect(screen.queryByText(/expected version/)).not.toBeInTheDocument();
  });

  it('should turn on publishing without asking and take it back from the toast', async () => {
    const accept = vi.fn().mockResolvedValue({ optInApplied: true });
    const update = vi.fn().mockResolvedValue({});
    renderQueue([item()], {
      priceChanges: { accept },
      pricingSync: {
        get: vi.fn().mockResolvedValue({
          currency: 'PLN',
          default: { mode: 'manual', rule: null },
          sources: [],
        }),
        update,
      },
    });

    await userEvent.click(await screen.findByTestId('row-accept'));
    const dialog = await screen.findByTestId('dialog-single-accept');
    await userEvent.click(within(dialog).getByRole('checkbox'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));

    expect(await findToastTitle('Later changes go out without asking')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Undo'));
    await waitFor(() => {
      // Mode only: the default rule must not be copied into the source (#3729).
      expect(update).toHaveBeenCalledWith(
        'dest-1',
        expect.objectContaining({ sourceOverrides: { 'src-1': { mode: 'manual' } } })
      );
    });
  });

  it('should offer publishing without asking to an admin only', async () => {
    renderQueue([item()], { session: OPERATOR });
    await userEvent.click(await screen.findByTestId('row-accept'));
    const dialog = await screen.findByTestId('dialog-single-accept');
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('should publish a price typed by hand from the row menu', async () => {
    const edit = vi.fn().mockResolvedValue(undefined);
    const { list } = renderQueue([item()], { priceChanges: { edit } });

    await openMenu(/More: Office chair/);
    await userEvent.click(await screen.findByTestId('row-edit'));
    const input = await screen.findByLabelText('Price including VAT');
    await userEvent.clear(input);
    list.mockResolvedValue({ items: [item({ publishing: true })], hiddenStaleCount: 0, total: 1 });
    await userEvent.type(input, '420{Enter}');

    await waitFor(() => {
      expect(edit).toHaveBeenCalledWith('ep-1', { manualPriceOverride: 420, expectedVersion: VERSION });
    });
    // The row names the price that is on its way, not the rule's.
    await waitFor(() => expect(screen.getByTestId('price-change-row')).toHaveTextContent('420.00'));
  });

  it('should keep the current price from the row menu', async () => {
    const ignore = vi.fn().mockResolvedValue(undefined);
    renderQueue([item()], { priceChanges: { ignore } });
    await openMenu(/More: Office chair/);
    await userEvent.click(await screen.findByTestId('row-ignore'));
    await waitFor(() => expect(ignore).toHaveBeenCalledWith('ep-1'));
  });

  describe('row states', () => {
    it('should offer nothing to decide while a price is being published', async () => {
      renderQueue([item({ publishing: true })]);
      expect(await screen.findByTestId('row-publishing')).toHaveTextContent('Publishing');
      expect(screen.queryByTestId('row-accept')).not.toBeInTheDocument();
      expect(screen.queryByTestId('row-more')).not.toBeInTheDocument();
      expect(screen.getByTestId('row-select')).toBeDisabled();
    });

    it('should say so when a price comes back unpublished', async () => {
      const { list } = renderQueue([item({ publishing: true })]);
      await screen.findByTestId('row-publishing');
      list.mockResolvedValue({ items: [item()], hiddenStaleCount: 0, total: 1 });
      // The queue re-reads every 3 s while anything is being published.
      expect(
        await screen.findAllByText(/The price was not published: Office chair, Allegro/, {}, { timeout: 5000 })
      ).not.toHaveLength(0);
    }, 10_000);

    it('should explain a currency mismatch and offer no publish', async () => {
      renderQueue([item({ blockReason: 'currency-mismatch', destinationCurrency: 'EUR' })]);
      expect(await screen.findByTestId('row-note')).toHaveTextContent(
        'The shop prices in PLN, this channel in EUR. Set the price in Allegro.'
      );
      expect(screen.queryByTestId('row-accept')).not.toBeInTheDocument();
      expect(screen.getByTestId('row-more')).toBeInTheDocument();
    });

    it('should send an admin to set an unknown currency, and an operator to the admin', async () => {
      const blocked = item({
        blockReason: 'destination-currency-unknown',
        destinationCurrency: null,
      });
      renderQueue([blocked]);
      expect(await screen.findByRole('link', { name: 'Set the currency' })).toHaveAttribute(
        'href',
        '/connections/dest-1/edit#channel-currency'
      );
      cleanup();

      renderQueue([blocked], { session: OPERATOR });
      expect(await screen.findByTestId('row-note')).toHaveTextContent('An admin can set it.');
      expect(screen.queryByRole('link', { name: 'Set the currency' })).not.toBeInTheDocument();
    });

    it('should fetch the new price when the shop changed it again', async () => {
      const refresh = vi.fn().mockResolvedValue(item());
      renderQueue([item({ needsRefresh: true })], { priceChanges: { refresh } });
      await userEvent.click(await screen.findByTestId('row-refresh'));
      await waitFor(() => expect(refresh).toHaveBeenCalledWith('ep-1'));
    });

    it('should let a kept price be undone', async () => {
      const unresolve = vi.fn().mockResolvedValue(undefined);
      renderQueue([item({ resolution: 'ignored', resolvedAt: VERSION })], { priceChanges: { unresolve } });
      expect(await screen.findByTestId('row-note')).toHaveTextContent('The current price stays.');
      await userEvent.click(screen.getByTestId('row-undo'));
      await waitFor(() => expect(unresolve).toHaveBeenCalledWith('ep-1'));
    });
  });

  describe('several at once', () => {
    it('should select only rows that can be published and send one consent for all of them', async () => {
      const bulkAccept = vi.fn().mockResolvedValue({ batchId: 'b', optInResults: [] });
      renderQueue([item(), SECOND, item({ id: 'ep-3', publishing: true })], {
        priceChanges: { bulkAccept },
      });
      await userEvent.click(await screen.findByRole('checkbox', { name: 'Select all' }));
      expect(screen.getByRole('region', { name: '2 prices selected' })).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
      const dialog = await screen.findByTestId('dialog-bulk-accept');
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
      await userEvent.click(within(dialog).getByRole('checkbox'));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));

      await waitFor(() => {
        expect(bulkAccept).toHaveBeenCalledWith([
          { id: 'ep-1', expectedVersion: VERSION, optInAutomatic: true },
          { id: 'ep-2', expectedVersion: VERSION, optInAutomatic: true },
        ]);
      });
      // One toast for both channels, so no Undo is hidden behind another.
      expect(await findToastDescription('Applies to: Allegro and Erli.')).toBeInTheDocument();
    });

    it('should keep the rows that failed selected', async () => {
      const ignore = vi.fn((id: string) => (id === 'ep-2' ? Promise.reject(new Error('x')) : Promise.resolve()));
      const { list } = renderQueue([item(), SECOND], { priceChanges: { ignore: ignore as never } });
      await userEvent.click(await screen.findByRole('checkbox', { name: 'Select all' }));
      await userEvent.click(screen.getByRole('button', { name: 'Keep current' }));
      expect(await findToastDescription(/1 price could not be kept/)).toBeInTheDocument();
      expect(screen.getByRole('region', { name: '1 price selected' })).toBeInTheDocument();
      // One read to open the page and one after both rows, not one per row.
      expect(ignore).toHaveBeenCalledTimes(2);
      expect(list).toHaveBeenCalledTimes(2);
    });

    it('should show checkboxes on a phone only when asked for', async () => {
      const { restore } = mockMobileViewport();
      try {
        renderQueue([item()]);
        await screen.findByTestId('price-change-row');
        expect(screen.queryByTestId('row-select')).not.toBeInTheDocument();
        await userEvent.click(screen.getByTestId('queue-more'));
        await userEvent.click(await screen.findByText('Select several'));
        expect(await screen.findByTestId('row-select')).toBeEnabled();
        expect(screen.queryByTestId('row-accept')).not.toBeInTheDocument();
      } finally {
        restore();
      }
    });
  });

  describe('access', () => {
    it('should show a viewer the prices and no actions', async () => {
      renderQueue([item()], { session: VIEWER });
      await screen.findByTestId('price-change-row');
      expect(screen.queryByTestId('row-accept')).not.toBeInTheDocument();
      expect(screen.queryByTestId('row-more')).not.toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('should show the actions disabled in a read-only demo', async () => {
      renderQueue([item()], { session: VIEWER, demoMode: true });
      expect(await screen.findByTestId('row-accept')).toBeDisabled();
      expect(screen.getByTestId('row-more')).toBeDisabled();
    });
  });

  describe('list', () => {
    it('should ask the server for the filters in the address and offer to clear them', async () => {
      const { list } = renderQueue([], { route: '/listings/price-changes?queueConn=dest-1&dir=up&big=1' });
      expect(await screen.findByText('Nothing matches these filters')).toBeInTheDocument();
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId: 'dest-1', direction: 'up', magnitudeLarge: true })
      );
      await userEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
      expect(await screen.findByText('All prices are up to date')).toBeInTheDocument();
    });

    it('should load more rows on request and stop at the server maximum', async () => {
      const { list } = renderQueue([item()], { page: { total: 300, hasMore: true } });
      await userEvent.click(await screen.findByRole('button', { name: 'Show more (1 of 300)' }));
      await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ limit: 200 })));
      expect(await screen.findByText(/You see 1 of 300 changes/)).toBeInTheDocument();
    });

    it('should mention changes hidden with a paused offer', async () => {
      renderQueue([item()], { page: { hiddenStaleCount: 2 } });
      expect(await screen.findByText(/2 changes are hidden/)).toBeInTheDocument();
    });

    it('should offer a retry when the list cannot be read', async () => {
      renderQueue([], { priceChanges: { list: vi.fn().mockRejectedValue(new Error('x')) } });
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });
  });
});
