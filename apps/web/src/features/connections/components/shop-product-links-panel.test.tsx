/**
 * ShopProductLinksPanel tests (#4729)
 *
 * @module features/connections/components
 */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastDescription,
  renderWithProviders,
} from '../../../test/test-utils';
import type {
  ShopProductLinkOverview,
  ShopProductLinkRow,
  ShopProductLinkStatus,
} from '../api/connections.types';
import { ShopProductLinksPanel } from './shop-product-links-panel';

const READY: ShopProductLinkOverview = {
  blocker: null,
  check: {
    checkId: 'check_1',
    phase: 'ready',
    readCount: 4,
    startedAt: '2026-12-30T10:00:00.000Z',
    finishedAt: '2026-12-30T10:05:00.000Z',
    failedAt: null,
  },
  counts: { suggested: 2, unclear: 1, unmatched: 1, linked: 1 },
};

function row(id: string, overrides: Partial<ShopProductLinkRow> = {}): ShopProductLinkRow {
  return {
    id,
    status: 'suggested',
    reason: null,
    method: 'sku',
    name: `Shop ${id}`,
    variantName: null,
    sku: `SKU-${id}`,
    barcode: null,
    url: null,
    removable: false,
    variants: [variant(`v-${id}`)],
    ...overrides,
  };
}

function variant(variantId: string): ShopProductLinkRow['variants'][number] {
  return {
    variantId,
    productId: `p-${variantId}`,
    productName: `Catalog ${variantId}`,
    attributes: { Size: 'M' },
    sku: null,
    barcode: null,
  };
}

const ROWS: Record<ShopProductLinkStatus, ShopProductLinkRow[]> = {
  suggested: [row('1'), row('2')],
  unclear: [
    row('3', {
      status: 'unclear',
      reason: 'several-in-catalogue',
      variants: [variant('red'), variant('blue')],
    }),
    row('4', { status: 'unclear', reason: 'different-variants' }),
  ],
  unmatched: [row('5', { status: 'unmatched', variants: [] })],
  linked: [
    row('6', { status: 'linked', removable: true }),
    row('7', { status: 'linked', removable: false }),
  ],
};

function renderPanel(overview: ShopProductLinkOverview): {
  start: ReturnType<typeof vi.fn>;
  approve: ReturnType<typeof vi.fn>;
  approveAll: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
} {
  const calls = {
    start: vi.fn().mockResolvedValue(undefined),
    approve: vi.fn().mockResolvedValue({ linked: 1, refused: 1 }),
    approveAll: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  renderWithProviders(<ShopProductLinksPanel connectionId="conn_1" />, {
    sessionAdapter: createAuthenticatedSessionAdapter(),
    apiClient: createMockApiClient({
      connections: {
        getShopProductLinks: vi.fn().mockResolvedValue(overview),
        listShopProductLinks: vi
          .fn()
          .mockImplementation((_id: string, { status }: { status: ShopProductLinkStatus }) =>
            Promise.resolve(ROWS[status])
          ),
        startShopProductCheck: calls.start,
        approveShopProductLinks: calls.approve,
        approveAllShopProductLinks: calls.approveAll,
        removeShopProductLink: calls.remove,
      },
    }),
  });
  return calls;
}

describe('ShopProductLinksPanel', () => {
  afterEach(cleanup);

  it('should start the first check', async () => {
    const { start } = renderPanel({ ...READY, check: null });

    fireEvent.click(await screen.findByRole('button', { name: 'Check the shop' }));

    await vi.waitFor(() => expect(start).toHaveBeenCalledWith('conn_1', { resume: false }));
  });

  it('should say how far a running check is, and show no rows yet', async () => {
    renderPanel({ ...READY, check: { ...READY.check!, phase: 'reading', readCount: 1200 } });

    expect(await screen.findByText(/1,200 products read so far/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('should continue a check that stopped', async () => {
    const { start } = renderPanel({
      ...READY,
      check: { ...READY.check!, phase: 'reading', failedAt: '2026-12-30T10:02:00.000Z' },
    });

    expect(await screen.findByText('The check has stopped')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Health tab' })).toHaveAttribute(
      'href',
      '/connections/conn_1?tab=health'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await vi.waitFor(() => expect(start).toHaveBeenCalledWith('conn_1', { resume: true }));
  });

  it('should ask for a catalog when the shop has none', async () => {
    renderPanel({ ...READY, blocker: 'no-master-catalogue' });

    expect(await screen.findByRole('link', { name: 'Choose a catalog' })).toHaveAttribute(
      'href',
      '/connections/conn_1/edit'
    );
  });

  it('should link the selected pairs and say which were refused', async () => {
    const { approve } = renderPanel(READY);

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Shop 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));

    expect(await findToastDescription('1 product linked')).toBeInTheDocument();
    expect(await findToastDescription(/^1 product could not be linked/)).toBeInTheDocument();
    expect(approve).toHaveBeenCalledExactlyOnceWith('conn_1', [{ linkId: '1' }]);
  });

  it('should link every clear pair only after the operator confirms', async () => {
    const { approveAll } = renderPanel(READY);

    fireEvent.click(await screen.findByRole('button', { name: 'Link all (2)' }));
    const dialog = await screen.findByRole('dialog');
    expect(approveAll).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Link' }));

    await vi.waitFor(() => expect(approveAll).toHaveBeenCalledExactlyOnceWith('conn_1'));
  });

  it('should offer a pick only where a pick can settle it', async () => {
    const { approve } = renderPanel(READY);

    fireEvent.click(await screen.findByRole('tab', { name: /Unclear/ }));

    expect(await screen.findByText(/split the variants of this product/)).toBeInTheDocument();
    const picks = screen.getAllByRole('button', { name: 'Link to this one' });
    expect(picks).toHaveLength(2);
    fireEvent.click(picks[1]);
    await vi.waitFor(() =>
      expect(approve).toHaveBeenCalledWith('conn_1', [{ linkId: '3', variantId: 'blue' }])
    );
  });

  it('should take back only a link made here', async () => {
    const { remove } = renderPanel(READY);

    fireEvent.click(await screen.findByRole('tab', { name: /^Linked/ }));

    expect(await screen.findByText('Added by OpenLinker')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Unlink' })
    );
    await vi.waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith('conn_1', '6'));
  });
});
