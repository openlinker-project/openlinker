import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { useLocation } from 'react-router-dom';
import type * as ReactRouterDom from 'react-router-dom';
import { renderWithProviders, createMockApiClient, createAuthenticatedSessionAdapter } from '../../test/test-utils';
import { mockMobileViewport } from '../../test/viewport';
import { ListingsListPage } from './listings-list-page';
import type {
  OfferLifecycleCounts,
  OfferMapping,
  OfferMappingCount,
  PaginatedOfferMappings,
} from '../../features/listings/api/listings.types';
import { getMessages } from '../../shared/i18n';
import type { SavedView } from '../../features/saved-views';

const ZERO_LIFECYCLE_COUNTS: OfferLifecycleCounts = {
  Active: 0,
  Invalid: 0,
  Draft: 0,
  Ended: 0,
  Unsynced: 0,
};

/**
 * The rows-only half of a page fixture (#2947), for a test that drives the two
 * stages apart. Derived from the same fixture so the two cannot disagree about
 * which rows they describe.
 */
function rowsOf(page: PaginatedOfferMappings): {
  items: PaginatedOfferMappings['items'];
  limit: number;
  offset: number;
} {
  return { items: page.items, limit: page.limit, offset: page.offset };
}

function emptyPage(counts: OfferLifecycleCounts = ZERO_LIFECYCLE_COUNTS): PaginatedOfferMappings {
  return { items: [], total: 0, limit: 20, offset: 0, lifecycleCounts: counts };
}

const navigateMock = vi.fn();
vi.mock('react-router-dom', async (): Promise<typeof ReactRouterDom> => {
  const actual = await vi.importActual<typeof ReactRouterDom>('react-router-dom');
  return { ...actual, useNavigate: (): typeof navigateMock => navigateMock };
});

const sampleMappings: PaginatedOfferMappings = {
  items: [
    {
      id: 'uuid-mapping-1',
      entityType: 'Offer',
      internalId: 'ol_variant_abc123',
      externalId: 'allegro-offer-999',
      platformType: 'allegro',
      connectionId: 'conn_allegro_1',
      context: null,
      createdAt: '2026-01-20T09:00:00.000Z',
      updatedAt: '2026-01-20T09:00:00.000Z',
      identity: {
        productId: 'ol_product_1',
        productName: 'Doniczka ceramiczna Terra',
        variantLabel: 'Terakota 24 cm',
        sku: 'TERRA-24-TER',
        ean: '5900000000138',
        imageUrl: null,
        isStale: false,
      },
      channelStatus: {
        publicationStatus: 'active',
        lifecycle: 'Active',
        validationMessages: [],
        lastStatusSyncedAt: '2026-01-20T09:30:00.000Z',
      },
      commercial: {
        price: '100.00',
        currency: 'PLN',
        availableQuantity: 41,
        lastCommercialSyncedAt: '2026-01-20T09:30:00.000Z',
      },
    },
    {
      id: 'uuid-mapping-2',
      entityType: 'Offer',
      internalId: 'ol_variant_def456',
      externalId: 'allegro-offer-888',
      platformType: 'allegro',
      connectionId: 'conn_allegro_1',
      context: { parentEntityType: 'Order' },
      createdAt: '2026-02-10T11:00:00.000Z',
      updatedAt: '2026-02-10T11:00:00.000Z',
      identity: {
        productId: 'ol_product_2',
        productName: 'Osłonka Nordic',
        variantLabel: 'Biały mat 18 cm',
        sku: 'NORD-18-WHT',
        ean: '5900000000212',
        imageUrl: null,
        isStale: false,
      },
      channelStatus: {
        publicationStatus: 'active',
        lifecycle: 'Active',
        validationMessages: [],
        lastStatusSyncedAt: '2026-02-10T11:30:00.000Z',
      },
      commercial: {
        price: '59.00',
        currency: 'PLN',
        availableQuantity: 0,
        lastCommercialSyncedAt: '2026-02-10T11:30:00.000Z',
      },
    },
  ],
  total: 2,
  limit: 20,
  offset: 0,
  lifecycleCounts: { ...ZERO_LIFECYCLE_COUNTS, Active: 2 },
};

// `createMockApiClient`'s own default connection (`sampleConnection`, shared
// across the whole FE test suite) models a shop - ProductMaster /
// InventoryMaster / OrderProcessorManager / OrderSource, deliberately no
// OfferManager (mirrors a real PrestaShop-only install). `/listings` is
// backed exclusively by OfferManager-capable connections (#2032 review round
// 2, finding 1), so relying on that shared default here would make every
// test in this file exercise the "no channels connected" empty state instead
// of the page's real behaviour - exactly the failure this fixture fixes.
// Mirrors the established per-feature-capability pattern already used for
// invoicing tests (see test-utils.tsx's own note on Invoicing connections).
const OFFER_MANAGER_CONNECTION = {
  id: 'conn_allegro_1',
  name: 'Allegro Store',
  platformType: 'allegro',
  status: 'active',
  config: {},
  credentialsBacked: true,
  adapterKey: 'allegro.publicapi.v1',
  enabledCapabilities: ['OfferManager'],
  supportedCapabilities: ['OfferManager'],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

/**
 * Thin wrapper over `createMockApiClient` that defaults `connections.list`
 * to an `OfferManager`-capable connection instead of the shared
 * shop-shaped default, so every test in this file exercises the page's real
 * behaviour unless it explicitly overrides `connections` itself (in which
 * case the override wins, same as `createMockApiClient`'s own merge order).
 */
function createListingsMockApiClient(
  overrides: Parameters<typeof createMockApiClient>[0] = {},
): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue([OFFER_MANAGER_CONNECTION]) },
    ...overrides,
  });
}

/** Opens the Channel dropdown (#4046) and returns its option labels, the "any" choice first. */
async function openChannelOptions(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
  const group = screen.getByRole('group', { name: 'Filters' });
  await user.click(within(group).getByRole('button', { name: /^Channel/ }));
  await waitFor(() => {
    expect(document.querySelector('.choice-pop__opt')).not.toBeNull();
  });
  return [...document.querySelectorAll('.choice-pop__opt')].map(
    (button) => button.textContent?.replace(/\d+$/, '') ?? '',
  );
}

function oneRow(overrides: Partial<OfferMapping>): PaginatedOfferMappings {
  return {
    ...sampleMappings,
    items: [{ ...sampleMappings.items[0], ...overrides }],
    total: 1,
  };
}

// Deliberately carries a DIFFERENT platformType than the rows it is wired to:
// the channel pill must resolve from the ROW, never from its connection.
const MISMATCHED_PLATFORM_CONNECTION = {
  id: 'conn_allegro_1',
  name: 'Erli Demo',
  platformType: 'erli',
  status: 'active',
  config: {},
  credentialsBacked: true,
  adapterKey: 'erli.shopapi.v1',
  enabledCapabilities: ['OfferManager'],
  supportedCapabilities: ['OfferManager'],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

/** The views strip: the lifecycle tabs are its built-in views (#4241). */
/** The Views menu (views have no tab strip since #4557), opened when it is not already. */
function tabStrip(): ReturnType<typeof within> {
  if (!screen.queryByRole('dialog', { name: 'Views' })) fireEvent.click(screen.getByRole('button', { name: /^Views/ }));
  return within(screen.getByRole('dialog', { name: 'Views' }));
}

/** Five lifecycle tabs, none of them claiming a number it does not know. */
function expectNoCountsOnTabs(): void {
  tabStrip();
  const tabs = Array.from(screen.getByRole('dialog', { name: 'Views' }).querySelectorAll('.sv-vrow > .sv-menu__item'));
  expect(tabs.length).toBeGreaterThanOrEqual(5);
  for (const tab of tabs) expect(tab.textContent).not.toMatch(/\d/);
}

/** The list's pagination bar, which carries the total the two-stage tests assert. */
function paginationNav(): HTMLElement {
  const nav = document.querySelector<HTMLElement>('nav.pagination');
  if (!nav) throw new Error('pagination bar not rendered');
  return nav;
}

describe('ListingsListPage', () => {
  afterEach(cleanup);
  afterEach(() => navigateMock.mockClear());
  describe('shop-level channel problems (#2231)', () => {
    const shopBlockedPage = (): PaginatedOfferMappings =>
      oneRow({
        channelStatus: {
          publicationStatus: 'inactive',
          lifecycle: 'Invalid',
          validationMessages: [
            'Finish verification in the Erli seller panel; the next status read clears it.',
            'Set the tax rate on the product and publish again.',
          ],
          validationProblems: [
            {
              code: 'shopKyc',
              summary: 'Shop verification incomplete',
              message:
                'Finish verification in the Erli seller panel; the next status read clears it.',
              scope: 'account',
            },
            {
              code: 'missingTaxRate',
              summary: 'No VAT rate set on Erli',
              message: 'Set the tax rate on the product and publish again.',
              scope: 'offer',
            },
          ],
          lastStatusSyncedAt: '2026-01-20T09:30:00.000Z',
        },
      });

    // What the count endpoint reports (#4045): the shop-level block counted
    // across every page, per connection, with the platform code.
    const SHOP_BLOCKED_ATTENTION = {
      sellingDeletedProduct: 0,
      shopBlocked: 1,
      shopBlockedByConnection: [
        {
          connectionId: 'conn_allegro_1',
          count: 1,
          problems: [
            {
              code: 'shopKyc',
              message: 'Finish verification in the Erli seller panel; the next status read clears it.',
            },
          ],
        },
      ],
    };

    it('should carry a shop-level problem in "blocked by shop", naming the connection (#4046)', async () => {
      const user = userEvent.setup();
      const list = vi.fn().mockResolvedValue({ ...shopBlockedPage(), attentionCounts: SHOP_BLOCKED_ATTENTION });
      const mockApi = createListingsMockApiClient({
        listings: { list },
        connections: { list: vi.fn().mockResolvedValue([MISMATCHED_PLATFORM_CONNECTION]) },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      const summary = await screen.findByRole('group', { name: 'Needs a look' });
      await waitFor(() => {
        expect(summary).toHaveTextContent('1blocked by shop');
      });
      // Nothing above the table any more: the notice moved into the summary.
      expect(screen.queryByText('Erli Demo reports a shop-level block.')).not.toBeInTheDocument();

      await user.click(within(summary).getByText('blocked by shop'));
      const pop = await screen.findByRole('dialog', { name: 'Shop-level block' });
      expect(within(pop).getByText('Erli Demo reports a shop-level block.')).toBeInTheDocument();
      expect(within(pop).getByText('1 listing is affected.')).toBeInTheDocument();
      // The raw channel code stays reachable for a support ticket.
      expect(within(pop).getByText('shopKyc')).toBeInTheDocument();
      expect(within(pop).getByRole('link', { name: 'Open connection' })).toHaveAttribute(
        'href',
        '/connections/conn_allegro_1',
      );

      await user.click(within(pop).getByRole('button', { name: 'Show these listings' }));
      await vi.waitFor(() => {
        const [filters] = list.mock.calls.filter((call) => call[1] !== undefined).at(-1) ?? [];
        expect(filters).toMatchObject({ shopBlocked: true });
      });
    });

    it('should keep the row on its own problem rather than repeating the shop one', async () => {
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(shopBlockedPage()) },
        connections: { list: vi.fn().mockResolvedValue([MISMATCHED_PLATFORM_CONNECTION]) },
      });

      const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('No VAT rate set on Erli');
      const reason = container.querySelector('.listing-cell__reason');
      expect(reason?.textContent).toBe('No VAT rate set on Erli');
      expect(reason?.className).not.toContain('listing-cell__reason--muted');
    });

    it('should mute the row of a listing whose only problem is the shop', async () => {
      const mockApi = createListingsMockApiClient({
        listings: {
          list: vi.fn().mockResolvedValue(
            oneRow({
              channelStatus: {
                publicationStatus: 'inactive',
                lifecycle: 'Invalid',
                validationMessages: ['Finish verification in the Erli seller panel.'],
                validationProblems: [
                  {
                    code: 'shopKyc',
                    summary: 'Shop verification incomplete',
                    message: 'Finish verification in the Erli seller panel.',
                    scope: 'account',
                  },
                ],
                lastStatusSyncedAt: '2026-01-20T09:30:00.000Z',
              },
            }),
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([MISMATCHED_PLATFORM_CONNECTION]) },
      });

      const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Blocked by a problem with the shop, not this listing');
      const reason = container.querySelector('.listing-cell__reason');
      expect(reason?.textContent).toBe('Blocked by a problem with the shop, not this listing');
      expect(reason?.className).toContain('listing-cell__reason--muted');
    });

    it('should raise no notice when every problem belongs to the offer', async () => {
      const mockApi = createListingsMockApiClient({
        listings: {
          list: vi.fn().mockResolvedValue(
            oneRow({
              channelStatus: {
                publicationStatus: 'inactive',
                lifecycle: 'Invalid',
                validationMessages: ['Set the tax rate on the product and publish again.'],
                validationProblems: [
                  {
                    code: 'missingTaxRate',
                    summary: 'No VAT rate set on Erli',
                    message: 'Set the tax rate on the product and publish again.',
                    scope: 'offer',
                  },
                ],
                lastStatusSyncedAt: '2026-01-20T09:30:00.000Z',
              },
            }),
          ),
        },
        connections: { list: vi.fn().mockResolvedValue([MISMATCHED_PLATFORM_CONNECTION]) },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      expect(await screen.findByText('No VAT rate set on Erli')).toBeInTheDocument();
      expect(screen.queryByText('Erli Demo reports a shop-level block.')).not.toBeInTheDocument();
    });
  });

  it('should show loading state initially', () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockReturnValue(new Promise(() => {})),
      },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    // Two independent `role="status"` regions legitimately coexist during the
    // very first load: the tab-count announcer and DataTableSkeleton's own
    // status region for the row table - a singular query is ambiguous here.
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
  });

  it('should lead each row with the catalog product name, variant and identifiers', async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockResolvedValue(sampleMappings),
      },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Doniczka ceramiczna Terra')).toBeInTheDocument();
    expect(screen.getByText('Terakota 24 cm')).toBeInTheDocument();
    expect(screen.getByText('Osłonka Nordic')).toBeInTheDocument();
    // The three identifiers group on the row's second line.
    expect(screen.getByText('allegro-offer-999')).toBeInTheDocument();
    expect(screen.getByText('TERRA-24-TER')).toBeInTheDocument();
    expect(screen.getByText('5900000000138')).toBeInTheDocument();
    // The raw internal-id column is gone - it is an identifier, not an identity.
    expect(screen.queryByText('ol_variant_abc123')).not.toBeInTheDocument();
    expect(container.querySelectorAll('.listing-cell')).toHaveLength(2);
  });

  it('should render the six redesigned column headers and drop the raw-ID ones', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual([
      'Listing',
      'Channel',
      'Connection',
      'Priceon channel',
      'Quantityon channel',
      // Not "when this listing changed" - when OL last read the channel. The
      // mobile card calls the identical value "Status read".
      'Updatedstatus read',
      // #4046 - the arrow column that opens the peek; its header is sr-only.
      'Details',
    ]);
  });

  it('should render a channel pill carrying the platform for its dot colour', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    expect(container.querySelectorAll('.channel-pill[data-channel="allegro"]')).toHaveLength(2);
  });

  it('should resolve the connection column from one batched read, not a per-row fetch', async () => {
    const connectionsList = vi.fn().mockResolvedValue([MISMATCHED_PLATFORM_CONNECTION]);
    const connectionGetById = vi.fn();
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
      connections: { list: connectionsList, getById: connectionGetById },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    // Scoped to the table, not the whole document: the fixture connection is
    // `OfferManager`-capable, so it also renders as the sole channel-select
    // option (#2030) - a whole-document query would ambiguously count that
    // option's own text alongside the two row cells it is meant to check.
    const table = container.querySelector('.listings-table');
    if (!table) throw new Error('listings table did not render');
    expect(within(table as HTMLElement).getAllByText('Erli Demo')).toHaveLength(2);
    expect(connectionGetById).not.toHaveBeenCalled();
    // The fixture's platformType ('erli') differs from its rows' ('allegro') -
    // the pill must follow the row.
    expect(container.querySelectorAll('.channel-pill[data-channel="allegro"]')).toHaveLength(2);
    expect(container.querySelector('.channel-pill[data-channel="erli"]')).toBeNull();
  });

  it('should date the channel price on the cell rather than repeating the Updated column', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    const price = container.querySelector('.price-cell');
    expect(price?.querySelector('.price-cell__value')?.textContent).toContain('100');
    expect(price?.getAttribute('title')).toMatch(/^Price and quantity on channel, last read /);
    // The commercial and status snapshots in this fixture share one instant
    // (#2024's common case), so no separate age line renders under the
    // price - the tooltip carries it, mirrored for a11y via sr-only text
    // rather than a second visible element (#2032 review thread 7).
    expect(container.querySelector('.price-cell__age')).toBeNull();
    expect(price?.textContent).toContain('Price and quantity on channel, last read');
    // No divergence in this fixture, so no stale flag.
    expect(price?.querySelector('.price-cell__stale')).toBeNull();
  });

  it('should flag the price as stale when its own reading is older than the visible status clock', async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockResolvedValue(
          oneRow({
            channelStatus: {
              publicationStatus: 'active',
              lifecycle: 'Active',
              validationMessages: [],
              lastStatusSyncedAt: '2026-01-20T12:00:00.000Z',
            },
            commercial: {
              price: '100.00',
              currency: 'PLN',
              availableQuantity: 41,
              // Over two hours behind the status read (#2032 review thread 7)
              // - the commercial write can fail while the status write it
              // rode in on succeeds, so the two clocks are not interchangeable.
              lastCommercialSyncedAt: '2026-01-20T09:30:00.000Z',
            },
          }),
        ),
      },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    expect(container.querySelector('.price-cell .price-cell__stale')).not.toBeNull();
    expect(screen.getByText('Stale')).toBeInTheDocument();
  });

  it('should badge a zero channel quantity as out of stock', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Out of stock')).toBeInTheDocument();
  });

  it('should render an unreported price and quantity as absent, never as zero', async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockResolvedValue(
          oneRow({
            commercial: {
              price: null,
              currency: null,
              availableQuantity: null,
              lastCommercialSyncedAt: '2026-01-20T09:30:00.000Z',
            },
          }),
        ),
      },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    expect(screen.getByLabelText('Price not reported by the channel')).toBeInTheDocument();
    expect(screen.getByLabelText('Quantity not reported by the channel')).toBeInTheDocument();
    expect(screen.queryByText('Out of stock')).not.toBeInTheDocument();
    // The reading is still dated even when neither value came back.
    expect(container.querySelector('.price-cell')?.getAttribute('title')).toMatch(/last read/);
  });

  it('should say no reading was taken - not that the channel withheld one - when no snapshot exists', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(oneRow({ commercial: null })) },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    // Both commercial cells state the same fact: nothing was ever persisted for
    // this offer. On a connection whose status-sync task is off, that is every
    // row - so neither cell may blame the marketplace for withholding a number.
    expect(screen.getAllByLabelText('No channel reading yet')).toHaveLength(2);
    expect(screen.queryByLabelText('Quantity not reported by the channel')).not.toBeInTheDocument();
  });

  it('should give a stale variant that still has channel stock a solid overselling treatment', async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockResolvedValue(
          oneRow({
            identity: {
              productId: 'ol_product_1',
              productName: 'Doniczka ceramiczna Terra',
              variantLabel: 'Terakota 24 cm',
              sku: 'TERRA-24-TER',
              ean: '5900000000138',
              imageUrl: null,
              isStale: true,
            },
          }),
        ),
      },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Selling deleted product')).toBeInTheDocument();
    expect(container.querySelector('.status-badge--solid')).toBeInTheDocument();
    expect(
      screen.getByText('Still 41 available on channel - the master product no longer exists'),
    ).toBeInTheDocument();
  });

  it('should mark an unsynced row without promising it will sync soon', async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockResolvedValue(
          oneRow({
            channelStatus: {
              publicationStatus: null,
              lifecycle: 'Unsynced',
              validationMessages: [],
              lastStatusSyncedAt: null,
            },
          }),
        ),
      },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Not synced')).toBeInTheDocument();
    expect(screen.getByLabelText('Channel status never read')).toBeInTheDocument();
  });

  it('should report a mapping whose variant no longer resolves instead of blanking the cell', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(oneRow({ identity: null })) },
    });

    const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('No linked variant')).toBeInTheDocument();
    expect(screen.getByText('allegro-offer-999')).toBeInTheDocument();
    // A listing OL can no longer key on, still selling on the channel, is the
    // same money-shaped state as a stale one - not quieter than a Draft chip.
    expect(screen.getByText('Unlinked')).toBeInTheDocument();
    expect(container.querySelector('.status-badge--solid')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Still 41 available on channel - no OpenLinker product is linked to this listing',
      ),
    ).toBeInTheDocument();
  });

  it('should show error state when fetch fails', async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockRejectedValue(new Error('Network error')),
      },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Unable to load listings')).toBeInTheDocument();
    expect(screen.getByText(getMessages('errors').status.other)).toBeInTheDocument();
  });

  it("should show the Active tab's own empty state when a connection exists but nothing is synced", async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockResolvedValue(emptyPage()),
      },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('No active listings')).toBeInTheDocument();
    expect(screen.getByText('Nothing here is currently live on a channel.')).toBeInTheDocument();
    // No connections CTA - a connection already exists (test-utils default).
    expect(screen.queryByRole('link', { name: 'Connect a channel' })).not.toBeInTheDocument();
  });

  it('should show a channel-connect empty state when no connections are configured', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(emptyPage()) },
      connections: { list: vi.fn().mockResolvedValue([]) },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('No channels connected yet')).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: 'Connect a channel' });
    expect(cta).toHaveAttribute('href', '/connections');
  });

  it('should show the channel-connect empty state when connections exist but none support OfferManager (#2032 review round 2, finding 1)', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(emptyPage()) },
      connections: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'conn_prestashop_1',
            name: 'PrestaShop Store',
            platformType: 'prestashop',
            status: 'active',
            config: {},
            credentialsBacked: true,
            adapterKey: 'prestashop.webservice.v1',
            // ProductMaster only - the /listings page can never render a row
            // for this connection, so the generic "not synced yet" empty
            // state must not be shown for it.
            enabledCapabilities: ['ProductMaster'],
            supportedCapabilities: ['ProductMaster'],
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ]),
      },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('No channels connected yet')).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: 'Connect a channel' });
    expect(cta).toHaveAttribute('href', '/connections');
    // The channel select must not offer a connection that can never produce a row.
    expect(screen.queryByRole('option', { name: 'PrestaShop Store' })).not.toBeInTheDocument();
  });

  it('should show a Clear filters button that clears filters when filters are active', async () => {
    const user = userEvent.setup();
    const mockApi = createListingsMockApiClient({
      listings: {
        list: vi.fn().mockResolvedValue(emptyPage()),
      },
    });

    renderWithProviders(<ListingsListPage />, {
      apiClient: mockApi,
      route: '/listings?search=unknown-offer',
    });

    expect(
      await screen.findByText('No offer mappings match the current filters.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByText('No active listings')).toBeInTheDocument();
  });

  it('renders a single "Publish products" entry (no separate shop CTA) with no pre-filter', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi, sessionAdapter: createAuthenticatedSessionAdapter() });

    const cta = await screen.findByRole('button', { name: /publish products/i });
    expect(cta).toBeInTheDocument();
    expect(cta).not.toBeDisabled();
    // The old duplicate CTAs are folded into the single unified entry (#1828).
    expect(screen.queryByRole('button', { name: /create offer/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /publish to shop/i })).not.toBeInTheDocument();
  });

  it('keeps the single unified entry even when a ProductPublisher (shop) connection exists', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
      connections: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'conn_woo_1',
            name: 'Main WooCommerce store',
            platformType: 'woocommerce',
            status: 'active',
            config: {},
            credentialsBacked: true,
            adapterKey: 'woocommerce.restapi.v3',
            enabledCapabilities: ['ProductPublisher'],
            supportedCapabilities: ['ProductPublisher'],
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ]),
      },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi, sessionAdapter: createAuthenticatedSessionAdapter() });

    expect(await screen.findByRole('button', { name: /publish products/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /publish to shop/i })).not.toBeInTheDocument();
  });

  describe('mobile card fold (#1965 frame 05)', () => {
    it('should fold to cards leading with the listing head and a four-fact list', async () => {
      const viewport = mockMobileViewport();
      try {
        const mockApi = createListingsMockApiClient({
          listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
          connections: { list: vi.fn().mockResolvedValue([MISMATCHED_PLATFORM_CONNECTION]) },
        });

        const { container } = renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

        await screen.findByText('Doniczka ceramiczna Terra');
        expect(container.querySelector('table')).not.toBeInTheDocument();
        expect(container.querySelectorAll('.data-table__card')).toHaveLength(2);
        // The head is frame 05's own reshape, not the table cell squeezed; the
        // four dropped columns become the fact list beneath it.
        expect(container.querySelectorAll('.listing-cell--card')).toHaveLength(2);
        const facts = container.querySelector('.listings-card-facts');
        expect(facts?.querySelectorAll('dt')).toHaveLength(4);
        expect([...(facts?.querySelectorAll('dt') ?? [])].map((dt) => dt.textContent)).toEqual([
          'Channel',
          'Connection',
          'Price on channel',
          'Quantity on channel',
        ]);
      } finally {
        viewport.restore();
      }
    });

    it('should keep the card head to name, variant and SKU, with the rest behind a disclosure', async () => {
      const viewport = mockMobileViewport();
      try {
        const user = userEvent.setup();
        const mockApi = createListingsMockApiClient({
          listings: { list: vi.fn().mockResolvedValue(oneRow({})) },
        });

        renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

        await screen.findByText('Doniczka ceramiczna Terra');
        expect(screen.getByText('Terakota 24 cm')).toBeInTheDocument();
        expect(screen.getByText('TERRA-24-TER')).toBeInTheDocument();
        // At 360px the offer id and EAN would take the product name's room, so
        // frame 05 drops them from the head - they move into the disclosure.
        expect(screen.queryByText('allegro-offer-999')).not.toBeInTheDocument();
        expect(screen.queryByText('5900000000138')).not.toBeInTheDocument();
        expect(screen.queryByText('ol_variant_abc123')).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /view full details/i }));

        expect(screen.getByText('allegro-offer-999')).toBeInTheDocument();
        expect(screen.getByText('5900000000138')).toBeInTheDocument();
        expect(screen.getByText('ol_variant_abc123')).toBeInTheDocument();
        expect(screen.getByText('Lifecycle')).toBeInTheDocument();
      } finally {
        viewport.restore();
      }
    });
  });

  describe('demo read-only viewer (#1663)', () => {
    const viewerSession = {
      sessionAdapter: createAuthenticatedSessionAdapter({
        id: 'u2',
        username: 'viewer',
        email: null,
        role: 'viewer',
        permissions: ['listings:read'],
      }),
    };

    function demoApiClient(): ReturnType<typeof createMockApiClient> {
      return createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
        connections: {
          list: vi.fn().mockResolvedValue([
            {
              id: 'conn_woo_1',
              name: 'Main WooCommerce store',
              platformType: 'woocommerce',
              status: 'active',
              config: {},
              credentialsBacked: true,
              adapterKey: 'woocommerce.restapi.v3',
              enabledCapabilities: ['ProductPublisher'],
              supportedCapabilities: ['ProductPublisher'],
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-01T00:00:00Z',
            },
          ]),
        },
        system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
      });
    }

    it('shows the unified "Publish products" entry enabled instead of hiding it', async () => {
      renderWithProviders(<ListingsListPage />, { apiClient: demoApiClient(), ...viewerSession });

      const publish = await screen.findByRole('button', { name: /publish products/i });
      expect(publish).not.toBeDisabled();
    });

    it('keeps the existing hide-when-missing behaviour for an unauthorized non-demo viewer', async () => {
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
        connections: {
          list: vi.fn().mockResolvedValue([
            {
              id: 'conn_woo_1',
              name: 'Main WooCommerce store',
              platformType: 'woocommerce',
              status: 'active',
              config: {},
              credentialsBacked: true,
              adapterKey: 'woocommerce.restapi.v3',
              enabledCapabilities: ['ProductPublisher'],
              supportedCapabilities: ['ProductPublisher'],
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-01T00:00:00Z',
            },
          ]),
        },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi, ...viewerSession });

      await screen.findByText('allegro-offer-999');
      expect(screen.queryByRole('button', { name: /publish products/i })).not.toBeInTheDocument();
    });
  });

  describe('lifecycle tabs (#2029)', () => {
    it('defaults to the Active tab and filters the request by lifecycle=Active', async () => {
      const list = vi.fn().mockResolvedValue(sampleMappings);
      const mockApi = createListingsMockApiClient({ listings: { list } });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(tabStrip().getByRole('button', { name: /^Active/ })).toHaveAttribute('aria-current', 'true');
      const calledWithActive = list.mock.calls.some(
        ([filters]) => (filters as { lifecycle?: string } | undefined)?.lifecycle === 'Active'
      );
      expect(calledWithActive).toBe(true);
    });

    it('reads a valid ?tab param, marks it active and filters the request by its lifecycle', async () => {
      const list = vi.fn().mockResolvedValue(emptyPage());
      const mockApi = createListingsMockApiClient({ listings: { list } });

      renderWithProviders(<ListingsListPage />, {
        apiClient: mockApi,
        route: '/listings?tab=ended',
      });

      expect(await screen.findByText('No ended listings')).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: /^Ended/ })).toHaveAttribute('aria-current', 'true');
      const calledWithEnded = list.mock.calls.some(
        ([filters]) => (filters as { lifecycle?: string } | undefined)?.lifecycle === 'Ended'
      );
      expect(calledWithEnded).toBe(true);
    });

    it('marks an ended offer as ended, drops its stale quantity and offers to list it again', async () => {
      const ended = {
        ...sampleMappings.items[0],
        channelStatus: {
          ...sampleMappings.items[0].channelStatus!,
          publicationStatus: 'ended' as const,
          lifecycle: 'Ended' as const,
        },
      };
      const list = vi.fn().mockResolvedValue({ ...sampleMappings, items: [ended], total: 1 });
      const mockApi = createListingsMockApiClient({ listings: { list } });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi, route: '/listings?tab=ended' });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(screen.getAllByText('Sale ended').length).toBeGreaterThan(0);
      expect(screen.queryByText('41')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'List again' })).toHaveAttribute(
        'href',
        '/listings/bulk-create/wizard?productIds=ol_product_1&variantIds=ol_variant_abc123&connectionId=conn_allegro_1',
      );
    });

    it('shows a refetch indicator while a tab switch is in flight, and clears it once it resolves (#2032 review round 2, finding 2)', async () => {
      const user = userEvent.setup();
      type Rows = ReturnType<typeof rowsOf>;
      let resolveSecondFetch: (value: Rows) => void = () => {};
      // The indicator tracks the ROWS query, which is the one a tab switch
      // refetches (#2947) - the counts query is keyed without `lifecycle` and
      // does not move at all.
      const listRows = vi
        .fn()
        .mockResolvedValueOnce(rowsOf(sampleMappings))
        .mockImplementationOnce(
          () =>
            new Promise<Rows>((resolve) => {
              resolveSecondFetch = resolve;
            }),
        );
      const mockApi = createListingsMockApiClient({ listings: { listRows } });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(document.querySelector('.listings-refetch-indicator')).toBeNull();

      await user.click(tabStrip().getByRole('button', { name: /^Draft/ }));

      // `keepPreviousData` keeps the Active tab's rows on screen while the
      // Draft tab's fetch is in flight - the indicator is the only signal
      // that a new request is running.
      await waitFor(() => {
        expect(document.querySelector('.listings-refetch-indicator')).not.toBeNull();
      });
      expect(screen.getByText('Doniczka ceramiczna Terra')).toBeInTheDocument();

      resolveSecondFetch(rowsOf(emptyPage()));

      await waitFor(() => {
        expect(document.querySelector('.listings-refetch-indicator')).toBeNull();
      });
    });

    it('falls back to the Active tab for an unrecognized ?tab param', async () => {
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(emptyPage()) },
      });

      renderWithProviders(<ListingsListPage />, {
        apiClient: mockApi,
        route: '/listings?tab=bogus',
      });

      expect(await screen.findByText('No active listings')).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: /^Active/ })).toHaveAttribute('aria-current', 'true');
    });

    it('updates the ?tab URL param and resets pagination to page 1 when a tab is clicked', async () => {
      const user = userEvent.setup();
      const list = vi.fn().mockResolvedValue(emptyPage());
      const mockApi = createListingsMockApiClient({ listings: { list } });

      renderWithProviders(<ListingsListPage />, {
        apiClient: mockApi,
        route: '/listings?offset=40',
      });

      await screen.findByText('No active listings');
      await user.click(tabStrip().getByRole('button', { name: /^Draft/ }));

      expect(await screen.findByText('No draft listings')).toBeInTheDocument();
      await vi.waitFor(() => {
        // The last ROWS call: the Channel dropdown's count probes (#4046) also
        // reach this spy, without pagination.
        const [filters, pagination] = list.mock.calls.filter((call) => call[1] !== undefined).at(-1) ?? [];
        expect((filters as { lifecycle?: string } | undefined)?.lifecycle).toBe('Draft');
        expect((pagination as { offset?: number } | undefined)?.offset).toBe(0);
      });
    });

    it("renders each tab's own count from lifecycleCounts, not the active bucket's row count", async () => {
      const mockApi = createListingsMockApiClient({
        listings: {
          listRows: vi.fn().mockResolvedValue(rowsOf(sampleMappings)),
          count: vi.fn().mockResolvedValue({ total: 13, lifecycleCounts: { Active: 7, Invalid: 3, Draft: 2, Ended: 1, Unsynced: 0 } }),
        },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      // The counts are a SECOND stage (#2947), so they land after the rows -
      // `findBy` rather than `getBy` is the difference, and it is the point.
      await screen.findByText('Doniczka ceramiczna Terra');
      expect(await tabStrip().findByRole('button', { name: 'Active, 7' })).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: /^Active/ })).toHaveTextContent('7');
      expect(tabStrip().getByRole('button', { name: /^Invalid/ })).toHaveTextContent('3');
      expect(tabStrip().getByRole('button', { name: /^Draft/ })).toHaveTextContent('2');
      expect(tabStrip().getByRole('button', { name: /^Ended/ })).toHaveTextContent('1');
      expect(tabStrip().getByRole('button', { name: /^Unsynced/ })).toHaveTextContent('0');
    });

    it('renders tab counts as unknown while loading, never as a placeholder zero', () => {
      const mockApi = createListingsMockApiClient({
        listings: {
          listRows: vi.fn().mockReturnValue(new Promise(() => {})),
          count: vi.fn().mockReturnValue(new Promise(() => {})),
        },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      // The lifecycle tabs are the views strip's built-in views (#4241). An
      // unknown count renders no number at all - never a 0.
      expectNoCountsOnTabs();
    });

    it("keeps every tab's already-known count visible - no skeleton reappears - while a switched-to tab is still loading its own rows", async () => {
      const user = userEvent.setup();
      const listRows = vi
        .fn()
        .mockResolvedValueOnce(rowsOf(sampleMappings))
        // The Draft tab's own row fetch never resolves in this test - it is the
        // "still loading" window the skeleton must not reappear during.
        .mockReturnValueOnce(new Promise(() => {}));
      const count = vi
        .fn()
        .mockResolvedValue({ total: 13, lifecycleCounts: { Active: 7, Invalid: 3, Draft: 2, Ended: 1, Unsynced: 0 } });
      const mockApi = createListingsMockApiClient({ listings: { listRows, count } });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(await tabStrip().findByRole('button', { name: 'Active, 7' })).toBeInTheDocument();

      await user.click(tabStrip().getByRole('button', { name: /^Draft/ }));

      // The counts query is keyed WITHOUT `lifecycle` (#2947), so a tab switch
      // is a cache hit and issues no second request at all - which is what now
      // keeps the four unchanged badges on screen, structurally, where a
      // hand-rolled ref and fingerprint used to.
      // The BUCKET request (the one carrying `includeLifecycleCounts`); the
      // Channel dropdown's per-connection probes (#4046) do follow the tab.
      expect(
        count.mock.calls.filter(([filters]) => (filters as { includeLifecycleCounts?: boolean }).includeLifecycleCounts),
      ).toHaveLength(1);
      expect(tabStrip().getByRole('button', { name: 'Active, 7' })).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: 'Invalid, 3' })).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: 'Draft, 2' })).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: 'Ended, 1' })).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: 'Unsynced, 0' })).toBeInTheDocument();
    });

    it("falls back to unknown counts - not the pre-search counts - once the search term changes and the new query has not resolved (#2029 round 2 review)", async () => {
      const listRows = vi
        .fn()
        .mockResolvedValueOnce(rowsOf(sampleMappings))
        .mockReturnValueOnce(new Promise(() => {}));
      // The new search term's count key has never been fetched before - it
      // hangs, which is the window during which the now-wrong "Active 7" must
      // not survive. Unlike a tab switch, a search change IS part of the count
      // key, so it genuinely refetches. Keyed on the filters, not on call order:
      // the Channel dropdown's probes (#4046) share this spy.
      const count = vi.fn(
        (filters?: { search?: string }): Promise<OfferMappingCount> =>
          filters?.search === 'brand new search term'
            ? new Promise<OfferMappingCount>(() => {})
            : Promise.resolve({ total: 13, lifecycleCounts: { Active: 7, Invalid: 3, Draft: 2, Ended: 1, Unsynced: 0 } }),
      );
      const mockApi = createListingsMockApiClient({ listings: { listRows, count } });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(await tabStrip().findByRole('button', { name: 'Active, 7' })).toBeInTheDocument();

      fireEvent.change(
        screen.getByLabelText('Search listings by product name, SKU, EAN or external ID'),
        { target: { value: 'brand new search term' } },
      );

      // Wait past the debounce window for the new (still-pending) requests.
      await vi.waitFor(() => {
        expect(count.mock.calls.some(([filters]) => filters?.search === 'brand new search term')).toBe(true);
      });

      // The stale count must not survive the filter change - it falls
      // through to the skeleton, the honest state while the real count for
      // the new search term is unknown.
      expect(tabStrip().queryByRole('button', { name: 'Active, 7' })).not.toBeInTheDocument();
      expectNoCountsOnTabs();
    });

    it("separates a tab's label from its count badge in the accessible name", async () => {
      const mockApi = createListingsMockApiClient({
        listings: {
          listRows: vi.fn().mockResolvedValue(rowsOf(sampleMappings)),
          count: vi.fn().mockResolvedValue({ total: 13, lifecycleCounts: { Active: 7, Invalid: 3, Draft: 2, Ended: 1, Unsynced: 0 } }),
        },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      // A missing separator collapses the JSX whitespace entirely, so the
      // accessible name would read the run-on "Active7" instead of "Active 7".
      expect(await tabStrip().findByRole('button', { name: 'Active, 7' })).toBeInTheDocument();
      expect(tabStrip().getByRole('button', { name: 'Invalid, 3' })).toBeInTheDocument();
    });

    it('announces via a live region once the tab counts resolve from skeleton to real numbers', async () => {
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      expect(screen.getByText('Loading listing counts…')).toBeInTheDocument();
      await screen.findByText('Doniczka ceramiczna Terra');
      expect(await screen.findByText('Listing counts loaded.')).toBeInTheDocument();
      expect(screen.queryByText('Loading listing counts…')).not.toBeInTheDocument();
    });
  });

  describe('lifecycle tab empty-state copy (#2042 review)', () => {
    it("does not overclaim the Draft bucket will go live, and avoids a double negative", async () => {
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(emptyPage()) },
      });

      renderWithProviders(<ListingsListPage />, {
        apiClient: mockApi,
        route: '/listings?tab=draft',
      });

      expect(await screen.findByText('No draft listings')).toBeInTheDocument();
      expect(
        screen.getByText('Nothing here is currently live, and none of it has been rejected.'),
      ).toBeInTheDocument();
      // Draft carries offers an operator deliberately deactivated and will
      // never relist - the copy must not promise a future "will go live".
      expect(screen.queryByText(/without being live yet/)).not.toBeInTheDocument();
    });

    it("does not borrow Draft's definition into the Invalid tab's empty state", async () => {
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(emptyPage()) },
      });

      renderWithProviders(<ListingsListPage />, {
        apiClient: mockApi,
        route: '/listings?tab=invalid',
      });

      expect(await screen.findByText('No invalid listings')).toBeInTheDocument();
      expect(
        screen.getByText('Nothing here has been rejected by a channel validator.'),
      ).toBeInTheDocument();
      // "taken offline" is Draft's defining case (a deliberately deactivated
      // offer), not Invalid's (validator-rejected) - it must not appear here.
      expect(screen.queryByText(/taken offline/)).not.toBeInTheDocument();
    });
  });

  describe('toolbar rework (#2030)', () => {
    const SECOND_CONNECTION = {
      id: 'conn_1',
      name: 'Main PrestaShop Store',
      platformType: 'prestashop',
      status: 'active',
      config: {},
      credentialsBacked: true,
      adapterKey: 'prestashop.webservice.v1',
      enabledCapabilities: ['ProductMaster'],
      supportedCapabilities: ['ProductMaster'],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const TWO_CONNECTIONS = [SECOND_CONNECTION, MISMATCHED_PLATFORM_CONNECTION];

    it('renders the channel dropdown with connection names for OfferManager-capable connections only, from one shared connections read', async () => {
      const user = userEvent.setup();
      const connectionsList = vi.fn().mockResolvedValue(TWO_CONNECTIONS);
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
        connections: { list: connectionsList },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      const optionLabels = await openChannelOptions(user);
      // SECOND_CONNECTION only has ProductMaster - /listings is backed
      // exclusively by offer mappings, so a ProductMaster-only connection can
      // never produce a row here and must not be offered as a filter option
      // (it would deterministically empty the table forever if selected).
      // Only the OfferManager-capable MISMATCHED_PLATFORM_CONNECTION appears.
      // This exact-equality check IS the "names only, never the raw id or
      // platformType" assertion - a separate whole-document `queryByText`
      // for those strings would be ambiguous by construction, since both
      // `sampleMappings` rows resolve to this same connection and each
      // legitimately shows its own id in the Connection column's `EntityLabel`
      // (that display is correct there, just not inside this select).
      expect(optionLabels).toEqual(['All channels', 'Erli Demo']);
      // The Connection column already reads `useConnectionsQuery()` once for the
      // whole page (#1996) - the toolbar select must reuse that same result
      // rather than firing a second connections request.
      expect(connectionsList).toHaveBeenCalledTimes(1);
    });

    it('excludes a connection that lacks OfferManager even when it is otherwise active and named', async () => {
      const user = userEvent.setup();
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
        connections: { list: vi.fn().mockResolvedValue([SECOND_CONNECTION]) },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(await openChannelOptions(user)).toEqual(['All channels']);
    });

    it('filters the request by the selected channel connection id', async () => {
      const user = userEvent.setup();
      const list = vi.fn().mockResolvedValue(sampleMappings);
      const mockApi = createListingsMockApiClient({
        listings: { list },
        connections: { list: vi.fn().mockResolvedValue(TWO_CONNECTIONS) },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      await openChannelOptions(user);
      await user.click(screen.getByRole('button', { name: /^Erli Demo/ }));

      await vi.waitFor(() => {
        const [filters] = list.mock.calls.filter((call) => call[1] !== undefined).at(-1) ?? [];
        expect((filters as { connectionId?: string } | undefined)?.connectionId).toBe(
          'conn_allegro_1',
        );
      });
      // The applied choice reads back on the button and as a pill.
      expect(within(screen.getByRole('group', { name: 'Filters' })).getByRole('button', { name: /Channel.*Erli Demo/ })).toBeInTheDocument();
    });

    it('no longer renders the pre-#2030 raw connection-id text input', async () => {
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
      });

      renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(screen.queryByLabelText('Filter by connection ID')).not.toBeInTheDocument();
      expect(screen.queryByPlaceholderText('Connection ID…')).not.toBeInTheDocument();
    });

    it('clears search and the channel from the pills but keeps the lifecycle tab (#4046)', async () => {
      const user = userEvent.setup();
      const mockApi = createListingsMockApiClient({
        listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
        connections: { list: vi.fn().mockResolvedValue(TWO_CONNECTIONS) },
      });

      renderWithProviders(<ListingsListPage />, {
        apiClient: mockApi,
        route: '/listings?search=terra&connectionId=conn_allegro_1&tab=draft&savedView=draft',
      });

      await screen.findByText('Doniczka ceramiczna Terra');
      expect(
        screen.getByLabelText('Search listings by product name, SKU, EAN or external ID'),
      ).toHaveValue('terra');
      expect(document.querySelectorAll('.filter-chip')).toHaveLength(2);
      expect(tabStrip().getByRole('button', { name: /^Draft/ })).toHaveAttribute('aria-current', 'true');

      // A plain URL-state reset (react-router `setSearchParams`), never a full
      // page reload. The tab is not a pill, so Clear all leaves it selected.
      await user.click(screen.getByRole('button', { name: 'Clear all' }));

      await vi.waitFor(() => {
        expect(
          screen.getByLabelText('Search listings by product name, SKU, EAN or external ID'),
        ).toHaveValue('');
      });
      expect(document.querySelectorAll('.filter-chip')).toHaveLength(0);
      expect(tabStrip().getByRole('button', { name: /^Draft/ })).toHaveAttribute('aria-current', 'true');
    });
  });

  /**
   * The two-stage total (#2947). This list has TWO second-stage numbers - the
   * pager total and the tab-bar buckets - and both must be absent rather than
   * zero while they are unknown.
   */
  describe('two-stage total (#2947)', () => {
    // A page reported FULL, so the rows imply no exact total.
    const fullPage = { items: sampleMappings.items.slice(0, 1), limit: 1, offset: 0 };

    // SHORT - one row against a limit of twenty - so `inferTotalFromPage`
    // derives the pager total exactly and `useListingsTotal` overrides `state`
    // to `'known'`. That override is the whole reason the tab bar must read
    // `lifecycleCountsState` instead, so a test of the failed-count tab bar is
    // only a test at all against a short page (#2957 review round 3, B1).
    const shortPage = { items: sampleMappings.items.slice(0, 1), limit: 20, offset: 0 };

    it('renders its rows while both aggregates are still in flight', async () => {
      renderWithProviders(<ListingsListPage />, {
        apiClient: createListingsMockApiClient({
          listings: {
            listRows: vi.fn().mockResolvedValue(fullPage),
            count: vi.fn().mockReturnValue(new Promise(() => {})),
          },
        }),
      });

      expect(await screen.findByText('Doniczka ceramiczna Terra')).toBeInTheDocument();
      expect(screen.getByText('1+')).toBeInTheDocument();
      // The tab bar is unknown, not empty: no numbers, never five zeroes.
      expectNoCountsOnTabs();
    });

    it('renders neither placeholder as 0 when the count FAILS on a FULL page', async () => {
      renderWithProviders(<ListingsListPage />, {
        apiClient: createListingsMockApiClient({
          listings: {
            listRows: vi.fn().mockResolvedValue(fullPage),
            count: vi.fn().mockRejectedValue(new Error('count blew up')),
          },
        }),
      });

      expect(await screen.findByText('Doniczka ceramiczna Terra')).toBeInTheDocument();
      expect(await screen.findByText(/count unavailable/i)).toBeInTheDocument();
      expect(screen.getByText('1+')).toBeInTheDocument();
      await screen.findByText('Listing counts unavailable.');
      expect(tabStrip().queryByText('0')).toBeNull();
      expect(document.querySelectorAll('.tabs__count-skeleton')).toHaveLength(0);
    });

    it('STOPS loading the tab bar when the count fails and the page implies its own total', async () => {
      // The case the page-level fix is actually for, and the one the FULL-page
      // test above cannot reach (#2957 review round 3, B1). A short page makes
      // `state` `'known'` while the buckets are `unavailable`, so this is the
      // only shape that distinguishes the two - reverting the page to
      // `totalStage.state` renders five skeletons here and passes everywhere
      // else. `retry` is false and nothing re-drives the count, so a skeleton
      // would spin for the life of the page: a positive claim that content is
      // arriving when nothing is coming.
      renderWithProviders(<ListingsListPage />, {
        apiClient: createListingsMockApiClient({
          listings: {
            listRows: vi.fn().mockResolvedValue(shortPage),
            count: vi.fn().mockRejectedValue(new Error('count blew up')),
          },
        }),
      });

      expect(await screen.findByText('Doniczka ceramiczna Terra')).toBeInTheDocument();
      // The pager is not rendered for a single-page result, so the discriminating
      // condition is asserted through its EFFECT rather than through the number:
      // a short page makes `state` `'known'`, and a tab bar reading `state`
      // therefore renders skeletons here while passing every other test.
      await screen.findByText('Listing counts unavailable.');
      expect(tabStrip().queryByText('0')).toBeNull();
      expect(document.querySelectorAll('.tabs__count-skeleton')).toHaveLength(0);
    });

    it('SUPPRESSES the total while the rows still belong to the previous tab', async () => {
      // The defect the suppression exists for (#2957 review I1, pinned in round
      // 4 after `rowsAreForAnotherTab = false` was found to pass all 50 tests).
      // The count key omits `lifecycle`, so clicking a tab re-derives the NEW
      // tab's bucket instantly from cached buckets, while `keepPreviousData`
      // still has the OLD tab's twenty rows on screen. Pair the two and the
      // summary reads "Showing 1-20 of 3" - a range wider than its own total.
      const user = userEvent.setup();
      const rows = Array.from({ length: 20 }, (_, i) => ({
        ...sampleMappings.items[0],
        id: `uuid-mapping-tab-${i}`,
        externalId: `allegro-offer-tab-${i}`,
      }));
      // The Draft page never resolves, so the placeholder window stays open.
      const listRows = vi
        .fn()
        .mockResolvedValueOnce({ items: rows, limit: 20, offset: 0 })
        .mockReturnValue(new Promise(() => {}));
      renderWithProviders(<ListingsListPage />, {
        apiClient: createListingsMockApiClient({
          listings: {
            listRows,
            count: vi.fn().mockResolvedValue({
              total: 1237,
              lifecycleCounts: { ...ZERO_LIFECYCLE_COUNTS, Active: 1234, Draft: 3 },
            }),
          },
        }),
      });

      // The lifecycle tab count shows the same number (format.number), so the
      // assertion is scoped to the pagination total it is about.
      await waitFor(() => expect(within(paginationNav()).getByText('1,234')).toBeInTheDocument());
      await user.click(tabStrip().getByRole('button', { name: /^Draft/ }));
      await waitFor(() => expect(listRows).toHaveBeenCalledTimes(2));

      // Draft's bucket is 3 and is already in hand - but the twenty rows on
      // screen are Active's, so stating it would contradict them. `20+` is the
      // floor those rows actually prove.
      expect(screen.getByText('20+')).toBeInTheDocument();
      expect(screen.queryByText(/Showing 1.*20 of 3\b/)).not.toBeInTheDocument();
    });

    it('keeps a KNOWN total on screen while paging, rather than blanking it', async () => {
      // The placeholder suppression must not fire on an ordinary page click
      // (#2957 review round 3, I3): the count key carries no offset, so the
      // number is already correct and blanking it to `20+` and back is the
      // flicker this epic exists to remove, one layer up.
      const user = userEvent.setup();
      const rows = Array.from({ length: 20 }, (_, i) => ({
        ...sampleMappings.items[0],
        id: `uuid-mapping-page-${i}`,
        externalId: `allegro-offer-${i}`,
      }));
      // The second page NEVER resolves, so the placeholder window stays open
      // for the assertion. With a resolving mock the window closes before the
      // test can look and the assertion passes against the broken code too.
      const listRows = vi
        .fn()
        .mockResolvedValueOnce({ items: rows, limit: 20, offset: 0 })
        .mockReturnValue(new Promise(() => {}));
      renderWithProviders(<ListingsListPage />, {
        apiClient: createListingsMockApiClient({
          listings: {
            listRows,
            count: vi.fn().mockResolvedValue({
              total: 1234,
              lifecycleCounts: { ...ZERO_LIFECYCLE_COUNTS, Active: 1234 },
            }),
          },
        }),
      });

      await waitFor(() => expect(within(paginationNav()).getByText('1,234')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: /next/i }));
      await waitFor(() => expect(listRows).toHaveBeenCalledTimes(2));

      // The rows are now a placeholder and the second page is still in flight.
      // The total is unaffected - the count key carries no offset - so it must
      // still read 1,234, not `20+` and not an em-dash.
      expect(within(paginationNav()).getByText('1,234')).toBeInTheDocument();
      expect(screen.queryByText('20+')).not.toBeInTheDocument();
    });
  });

});

describe('ListingsListPage one filter system (#4046)', () => {
  afterEach(cleanup);

  const ATTENTION = { sellingDeletedProduct: 2, shopBlocked: 0, shopBlockedByConnection: [] };

  it('switches between All listings and Price changes from the page head, with one tab row', async () => {
    const user = userEvent.setup();
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(<ListingsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Doniczka ceramiczna Terra');
    // The lifecycle tabs are the views strip now (#4241): the page has no tablist of its own.
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Views/ })).toBeInTheDocument();
    const views = screen.getByRole('radiogroup', { name: 'Listings views' });
    expect(within(views).getByRole('radio', { name: /All listings/ })).toHaveAttribute('aria-checked', 'true');

    await user.click(within(views).getByRole('radio', { name: /Price changes/ }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Views/ })).not.toBeInTheDocument();
    });
  });

  it('counts live offers selling a deleted product and filters on them', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue({ ...sampleMappings, attentionCounts: ATTENTION });
    const mockApi = createListingsMockApiClient({ listings: { list } });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    const summary = await screen.findByRole('group', { name: 'Needs a look' });
    await waitFor(() => {
      expect(summary).toHaveTextContent('2selling deleted');
    });

    await user.click(within(summary).getByText('selling deleted'));
    await user.click(await screen.findByRole('button', { name: /Live offers selling a deleted product/ }));

    await vi.waitFor(() => {
      const [filters] = list.mock.calls.filter((call) => call[1] !== undefined).at(-1) ?? [];
      expect(filters).toMatchObject({ staleSignal: 'selling' });
    });
    expect(document.querySelector('.filter-chip__value')?.textContent).toBe('Selling deleted');
  });

  it('never renders 0 for a needs-a-look number it does not know', async () => {
    const mockApi = createListingsMockApiClient({
      listings: {
        listRows: vi.fn().mockResolvedValue(rowsOf(sampleMappings)),
        count: vi.fn().mockReturnValue(new Promise(() => {})),
      },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    const summary = await screen.findByRole('group', { name: 'Needs a look' });
    expect(summary).toHaveTextContent('-blocked by shop');
    expect(summary).toHaveTextContent('-selling deleted');
  });

  it('opens the price-change queue from "price changes"', async () => {
    const user = userEvent.setup();
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    const summary = await screen.findByRole('group', { name: 'Needs a look' });
    await user.click(within(summary).getByText('price changes'));
    await user.click(await screen.findByRole('button', { name: 'Review price changes' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Views/ })).not.toBeInTheDocument();
    });
  });

  it('opens a peek on a row click instead of leaving the page, and walks rows with j and k', async () => {
    const user = userEvent.setup();
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(<ListingsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Doniczka ceramiczna Terra');
    await user.click(screen.getAllByRole('row')[1]);

    const peek = await screen.findByRole('dialog');
    expect(navigateMock).not.toHaveBeenCalled();
    expect(within(peek).getByText('1 of 2')).toBeInTheDocument();
    expect(within(peek).getByRole('link', { name: 'Open listing' })).toHaveAttribute('href', '/listings/uuid-mapping-1');
    expect(within(peek).getByRole('link', { name: 'Open product' })).toHaveAttribute('href', '/products/ol_product_1');
    expect(within(peek).getByRole('button', { name: 'Edit offer' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'j' });
    await waitFor(() => {
      expect(within(screen.getByRole('dialog')).getByText('2 of 2')).toBeInTheDocument();
    });
  });

  it('re-reads the channel status from the peek', async () => {
    const user = userEvent.setup();
    const refresh = vi.fn().mockResolvedValue({ outcome: 'refreshed' });
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings), refreshOfferPublicationStatus: refresh },
    });

    renderWithProviders(<ListingsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Doniczka ceramiczna Terra');
    await user.click(screen.getAllByRole('button', { name: /Open details for/ })[0]);
    await user.click(await screen.findByRole('button', { name: 'Check status' }));

    await waitFor(() => {
      expect(refresh).toHaveBeenCalledWith('conn_allegro_1', 'allegro-offer-999', 'ol_variant_abc123');
    });
  });

  it('shows per-channel counts in the Channel dropdown', async () => {
    const user = userEvent.setup();
    const count = vi.fn((filters?: { connectionId?: string; includeLifecycleCounts?: boolean }) =>
      Promise.resolve(
        filters?.includeLifecycleCounts
          ? { total: 2, lifecycleCounts: { ...ZERO_LIFECYCLE_COUNTS, Active: 2 } }
          : { total: filters?.connectionId === 'conn_allegro_1' ? 17 : 0 },
      ),
    );
    const mockApi = createListingsMockApiClient({
      listings: { listRows: vi.fn().mockResolvedValue(rowsOf(sampleMappings)), count },
    });

    renderWithProviders(<ListingsListPage />, { apiClient: mockApi });

    await screen.findByText('Doniczka ceramiczna Terra');
    await user.click(within(screen.getByRole('group', { name: 'Filters' })).getByRole('button', { name: /^Channel/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Allegro/ })).toHaveTextContent('17');
    });
  });
});

describe('ListingsListPage saved views (#4241)', () => {
  afterEach(cleanup);

  function LocationProbe(): React.ReactElement {
    const location = useLocation();
    return <output data-testid="location">{location.search}</output>;
  }
  const params = (): URLSearchParams =>
    new URLSearchParams(screen.getByTestId('location').textContent ?? '');

  const personalDefault: SavedView = {
    id: 'sv-draft-narrow',
    pageKey: 'listings',
    name: 'My drafts',
    scope: 'personal',
    definition: { v: 1, query: 'tab=draft', sort: null, columns: ['channel', 'price'], parts: {} },
    revision: 1,
    isDefault: true,
    ownerUserId: 'u1',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  } as unknown as SavedView;

  it('applies the built-in Active view to the address when it carries no state, with no sort', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(
      <>
        <ListingsListPage />
        <LocationProbe />
      </>,
      { apiClient: mockApi },
    );

    await screen.findByText('Doniczka ceramiczna Terra');
    await waitFor(() => expect(params().get('savedView')).toBe('active'));
    expect(params().has('sort')).toBe(false);
    expect(params().has('tab')).toBe(false);
    expect(tabStrip().getByRole('button', { name: /^Active/ })).toHaveAttribute('aria-current', 'true');
  });

  it('applies the personal default view: its filters drive the request and its columns drive the table', async () => {
    const list = vi.fn().mockResolvedValue(emptyPage());
    const mockApi = createListingsMockApiClient({
      listings: { list },
      savedViews: { list: vi.fn().mockResolvedValue([personalDefault]) },
    });

    renderWithProviders(
      <>
        <ListingsListPage />
        <LocationProbe />
      </>,
      { apiClient: mockApi },
    );

    await waitFor(() => expect(params().get('savedView')).toBe('sv-draft-narrow'));
    expect(params().get('tab')).toBe('draft');
    await waitFor(() => {
      expect(
        list.mock.calls.some(([filters]) => (filters as { lifecycle?: string } | undefined)?.lifecycle === 'Draft'),
      ).toBe(true);
    });
  });

  it('writes the tab and the applied view to the address when a view is picked', async () => {
    const user = userEvent.setup();
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(
      <>
        <ListingsListPage />
        <LocationProbe />
      </>,
      { apiClient: mockApi },
    );

    await screen.findByText('Doniczka ceramiczna Terra');
    await user.click(tabStrip().getByRole('button', { name: /^Invalid/ }));

    await waitFor(() => expect(params().get('tab')).toBe('invalid'));
    expect(params().get('savedView')).toBe('invalid');
    expect(params().has('sort')).toBe(false);
  });

  it('leaves the price-changes mode untouched: the mode param survives and never becomes a filter', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(
      <>
        <ListingsListPage />
        <LocationProbe />
      </>,
      { apiClient: mockApi, route: '/listings?view=queue' },
    );

    expect(screen.queryByRole('button', { name: /^Views/ })).not.toBeInTheDocument();
    await waitFor(() => expect(params().get('savedView')).toBe('active'));
    expect(params().get('view')).toBe('queue');
    expect(params().has('tab')).toBe(false);
  });

  it('reports a filter the applied view does not carry as an edit of it', async () => {
    const mockApi = createListingsMockApiClient({
      listings: { list: vi.fn().mockResolvedValue(sampleMappings) },
    });

    renderWithProviders(<ListingsListPage />, {
      apiClient: mockApi,
      route: '/listings?savedView=active&connectionId=conn_allegro_1',
    });

    await screen.findByText('Doniczka ceramiczna Terra');
    // A built-in view is never overwritten, so its edit bar offers only to save the list as a view.
    expect(await screen.findByRole('button', { name: 'Save as view…' })).toBeInTheDocument();
  });
});
