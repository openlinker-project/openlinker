import { cleanup, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type * as ReactRouterDom from 'react-router-dom';
import {
  renderWithProviders,
  createMockApiClient,
  createAuthenticatedSessionAdapter,
} from '../../test/test-utils';
import { ProductsListPage } from './products-list-page';
import { findViewItem, openViewsMenu, pickView } from '../../test/views-menu';
import type { PaginatedProducts } from '../../features/products/api/products.types';
import type * as DemoModule from '../../features/demo';
import { getMessages } from '../../shared/i18n';
import type { Permission } from '../../shared/auth/session.types';

const captureDemoEvent = vi.fn();
vi.mock('../../features/demo', async (importOriginal): Promise<typeof DemoModule> => {
  const actual = await importOriginal<typeof DemoModule>();
  return { ...actual, captureDemoEvent: (...args: unknown[]): unknown => captureDemoEvent(...args) };
});

const navigateMock = vi.fn();
vi.mock('react-router-dom', async (): Promise<typeof ReactRouterDom> => {
  const actual = await vi.importActual<typeof ReactRouterDom>('react-router-dom');
  return {
    ...actual,
    useNavigate: (): typeof navigateMock => navigateMock,
  };
});

// A single active OfferCreator (Allegro) connection so the capability-gated
// "Create offers" CTA renders with the marketplace-named label (#1096).
const allegroConnection = {
  id: 'conn_allegro',
  name: 'My Allegro',
  status: 'active',
  platformType: 'allegro',
  supportedCapabilities: ['OfferManager', 'OfferCreator'],
} as const;

const sampleProducts: PaginatedProducts = {
  items: [
    {
      id: 'ol_product_abc123',
      name: 'Test Product',
      sku: 'SKU-001',
      price: 29.99,
      currency: 'PLN',
      description: null,
      images: ['https://cdn.example.com/test-product.jpg'],
      createdAt: '2026-01-15T10:00:00.000Z',
      updatedAt: '2026-01-15T10:00:00.000Z',
      // Cockpit list-enrichment fields (#1720).
      totalAvailable: 12,
      totalReserved: 2,
      stockUpdatedAt: '2026-01-15T10:00:00.000Z',
      variantCount: 2,
      externalIds: [
        { externalId: '55', platformType: 'prestashop', connectionId: 'conn_presta' },
      ],
      listingsCoverage: [
        { connectionId: 'conn_allegro', platformType: 'allegro', listedVariants: 1 },
        // Stray coverage row for a connection the operator does not have -
        // must never produce a pill (connection-driven rendering).
        { connectionId: 'conn_ghost', platformType: 'erli', listedVariants: 2 },
      ],
    },
    {
      id: 'ol_product_def456',
      name: 'Another Product',
      sku: null,
      price: null,
      currency: null,
      description: null,
      images: null,
      createdAt: '2026-02-01T10:00:00.000Z',
      updatedAt: '2026-02-01T10:00:00.000Z',
      totalAvailable: 3,
      totalReserved: 0,
      variantCount: 1,
      listingsCoverage: [
        { connectionId: 'conn_allegro', platformType: 'allegro', listedVariants: 1 },
      ],
    },
  ],
  total: 2,
  limit: 20,
  offset: 0,
};

/** Main table-query pagination - distinguishes it from limit:1 KPI probes. */
const PAGE = { limit: 20, offset: 0 };

/** Trips every media query, DataTable's card breakpoint included. */
function mockMobileViewport(): { restore: () => void } {
  const spy = vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: true,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
  return { restore: () => spy.mockRestore() };
}

describe('ProductsListPage', () => {
  beforeEach(() => {
    // shouldAdvanceTime allows waitFor/findBy to work while still controlling
    // timers so we can flush pending debounce timers in afterEach.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    navigateMock.mockReset();
    captureDemoEvent.mockClear();
  });

  afterEach(() => {
    // Flush pending debounce timers before environment teardown to prevent
    // "window is not defined" unhandled errors from useDebouncedValue.
    vi.runAllTimers();
    vi.useRealTimers();
  });
  afterEach(cleanup);

  it('should warn that deleted products are still on sale and link to the listings filter', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }) },
      listings: { getSaleHoldAttentionCount: vi.fn().mockResolvedValue({ productsStillOnSale: 3 }) } as never,
    });
    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });
    const banner = await screen.findByTestId('sale-hold-banner');
    expect(banner).toHaveTextContent('3 products deleted at the source are still on sale');
    expect(screen.getByRole('link', { name: 'Show these listings' })).toHaveAttribute(
      'href',
      '/listings?staleSignal=selling',
    );
  });

  it('should say the count could not be read instead of showing nothing', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }) },
      listings: { getSaleHoldAttentionCount: vi.fn().mockRejectedValue(new Error('down')) } as never,
    });
    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });
    expect(await screen.findByTestId('sale-hold-banner-failed')).toBeInTheDocument();
  });

  it('should show no sale-hold banner when nothing deleted is still on sale', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }) },
    });
    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });
    await screen.findAllByRole('status');
    expect(screen.queryByTestId('sale-hold-banner')).not.toBeInTheDocument();
  });

  it('should show loading state initially', () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockReturnValue(new Promise(() => {})),
      },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    // More than one status region: the skeleton and (for a session that cannot
    // write bundles) the view-only notice (#3624).
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
  });

  it('should open the peek for a product off the current page when ?peek= names it', async () => {
    const offPage = { ...sampleProducts.items[0], id: 'ol_product_offpage', name: 'Off Page Product' };
    const list = vi.fn().mockImplementation((filters?: { productId?: string }) =>
      Promise.resolve(
        filters?.productId === 'ol_product_offpage'
          ? { ...sampleProducts, items: [offPage], total: 1 }
          : sampleProducts,
      ),
    );
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi, route: '/products?peek=ol_product_offpage' });

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Off Page Product')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ productId: 'ol_product_offpage' }),
      expect.objectContaining({ limit: 1 }),
    );
  });

  it('should show products table when data loads', async () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue(sampleProducts),
      },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Test Product')).toBeInTheDocument();
    expect(screen.getByText('SKU-001')).toBeInTheDocument();
    // Intl.NumberFormat glyphs vary between runtimes — match amount + ISO code.
    expect(screen.getByText(/29[.,]99/)).toBeInTheDocument();
    expect(screen.getByText(/PLN/)).toBeInTheDocument();
    expect(screen.getByText('Another Product')).toBeInTheDocument();
  });

  it('should carry the stock list test ids from the stock mockup on the table, rows and name links', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    expect(screen.getByTestId('stock-list-table')).toBeInTheDocument();
    const row = screen.getByTestId('stock-list-row-SKU-001');
    expect(within(row).getByTestId('stock-list-open-SKU-001')).toHaveTextContent('Test Product');
  });

  it('captures demo_products_viewed once with a result-count bucket on load (#1788)', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_products_viewed', {
      resultCountBucket: '1-10',
    });
    expect(captureDemoEvent).toHaveBeenCalledTimes(1);
  });

  it('passes default server params (sort createdAt desc, page size 20) to the list call', async () => {
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ search: undefined, stock: undefined }),
      PAGE,
      { field: 'createdAt', dir: 'desc' },
    );
  });

  it('renders stock as a bare number tinted by its level, with no stock badge', async () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue({
          ...sampleProducts,
          items: [
            ...sampleProducts.items,
            { ...sampleProducts.items[1]!, id: 'ol_product_zero', name: 'Empty Product', totalAvailable: 0 },
          ],
          total: 3,
        }),
      },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    const table = screen.getByRole('table');
    // 12 → neutral; 3 → yellow (threshold 5); 0 → red.
    expect(within(table).getByRole('button', { name: '12 pcs, In stock' })).toHaveAttribute('data-tone', 'ok');
    expect(within(table).getByRole('button', { name: '3 pcs, Low stock' })).toHaveAttribute('data-tone', 'low');
    expect(within(table).getByRole('button', { name: '0 pcs, Out of stock' })).toHaveAttribute('data-tone', 'zero');
    // The status words and the reserved line moved into the hover card.
    expect(within(table).queryByText('In stock')).toBeNull();
    expect(within(table).queryByText('Low stock')).toBeNull();
    expect(within(table).queryByText('reserved 2')).toBeNull();
    expect(within(table).queryByText('to sell')).toBeNull();
  });

  it('explains the stock colour, the threshold and the reserved units on hover', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.hover(screen.getByRole('button', { name: '12 pcs, In stock' }));
    const panel = await screen.findByRole('region', { name: '12 pcs, In stock' });
    expect(within(panel).getByText('On hand').nextSibling).toHaveTextContent('12 pcs');
    expect(within(panel).getByText('Reserved').nextSibling).toHaveTextContent('2 pcs');
    expect(within(panel).getByText('Low-stock threshold').nextSibling).toHaveTextContent('5 pcs');
    expect(within(panel).getByText('neutral: in stock').closest('li')).toHaveAttribute('data-current', 'true');
    expect(within(panel).getByText('yellow: at the threshold or below').closest('li')).not.toHaveAttribute('data-current');
    expect(within(panel).getByText('red: none left')).toBeInTheDocument();
  });

  it('renders the stock badge from what can be sold and never shows null as out of stock', async () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue({
          ...sampleProducts,
          items: [
            { ...sampleProducts.items[0]!, totalAvailable: 40, availableToPromise: 3, atpProvenance: 'computed' },
            { ...sampleProducts.items[1]!, totalAvailable: 0, availableToPromise: null, atpProvenance: 'unknown' },
          ],
        }),
      },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    const table = screen.getByRole('table');
    // Master says 40 (would read "In stock"); available to promise is 3.
    expect(within(table).getByRole('button', { name: '3 pcs, Low stock' })).toHaveAttribute('data-tone', 'low');
    expect(within(table).getAllByText('Not known').length).toBeGreaterThan(0);
    // "Unknown" is still the name a connection chip falls back to for an
    // unresolved connection; what must never carry it is a stock badge.
    const unknownLabels = within(table)
      .queryAllByText('Unknown')
      .filter(
        (el) =>
          !el.classList.contains('connection-chip__label') &&
          !el.classList.contains('connection-chip__name'),
      );
    expect(unknownLabels).toHaveLength(0);
    expect(within(table).queryByText('Out of stock')).toBeNull();
  });

  it('renders coverage pills only for connections the operator has (Allegro-only install)', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    const { container } = renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await waitFor(() => {
      expect(container.querySelectorAll('.coverage-pill').length).toBeGreaterThan(0);
    });
    const pills = Array.from(container.querySelectorAll('.coverage-pill'));
    // One pill per row, both for the sole Allegro connection - the stray
    // erli coverage row on the first product produces no pill.
    expect(pills).toHaveLength(2);
    expect(pills.every((p) => p.getAttribute('data-channel') === 'allegro')).toBe(true);
    // First product: 1 of 2 variants listed → partial.
    expect(pills[0]).toHaveClass('coverage-pill--partial');
    // Second product: 1 of 1 listed → full.
    expect(pills[1]).toHaveClass('coverage-pill--full');
  });

  it('renders a coverage pill for a ShopProduct (WooCommerce) connection too (#1838 follow-up fix)', async () => {
    // Coverage pills previously stayed keyed to the marketplace OfferCreator
    // subset, so a product published to a shop connection (ShopProduct
    // mapping, ProductPublisher capability) showed no coverage indication at
    // all - this is the regression test for that fix.
    const wooConnection = {
      id: 'conn_woo',
      name: 'My WooCommerce',
      status: 'active',
      platformType: 'woocommerce',
      supportedCapabilities: ['OfferManager', 'ProductPublisher'],
      enabledCapabilities: ['ProductPublisher'],
    } as const;
    const products: PaginatedProducts = {
      items: [
        {
          ...sampleProducts.items[0]!,
          listingsCoverage: [
            { connectionId: 'conn_woo', platformType: 'woocommerce', listedVariants: 2 },
          ],
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    };
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(products) },
      connections: { list: vi.fn().mockResolvedValue([wooConnection]) },
    });

    const { container } = renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await waitFor(() => {
      expect(container.querySelectorAll('.coverage-pill').length).toBeGreaterThan(0);
    });
    const pills = Array.from(container.querySelectorAll('.coverage-pill'));
    expect(pills).toHaveLength(1);
    expect(pills[0]).toHaveAttribute('data-channel', 'woocommerce');
    // 2 of 2 variants listed → full.
    expect(pills[0]).toHaveClass('coverage-pill--full');
  });

  it('should show muted price with hover explanation when currency is absent', async () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue({
          items: [
            {
              ...sampleProducts.items[0],
              id: 'ol_product_nocur',
              name: 'Currencyless Product',
              price: 19.99,
              currency: null,
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
        }),
      },
    });

    const { container } = renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await within(container).findByText('Currencyless Product');
    const amount = container.querySelector<HTMLElement>('span[title="Currency unknown"]');
    expect(amount).not.toBeNull();
    expect(amount?.textContent).toBe('19.99');
  });

  it('should show error state when fetch fails', async () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockRejectedValue(new Error('Network error')),
      },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('Unable to load products')).toBeInTheDocument();
    expect(screen.getAllByText(getMessages('errors').status.other).length).toBeGreaterThan(0);
  });

  describe('with a stubbed object-url api', () => {
    beforeEach(() => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:proxied-thumb');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    });

    // Restored so later tests in this file do not depend on running after this one.
    afterEach(() => {
      vi.mocked(URL.createObjectURL).mockRestore();
      vi.mocked(URL.revokeObjectURL).mockRestore();
    });

    it('should load the thumbnail through the API image proxy when a product has a picture', async () => {
      const requestBlob = vi.fn().mockResolvedValue(new Blob(['x']));
      const mockApi = createMockApiClient({
        products: {
          list: vi.fn().mockResolvedValue(sampleProducts),
        },
        requestBlob,
      });

      const { container } = renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      await within(container).findByText('Test Product');
      await waitFor(() => {
        expect(container.querySelector('img[src="blob:proxied-thumb"]')).not.toBeNull();
      });
      expect(requestBlob).toHaveBeenCalledWith('/products/ol_product_abc123/images/0');
      // The stored shop url never reaches an <img> (#3915).
      expect(
        container.querySelector('img[src="https://cdn.example.com/test-product.jpg"]'),
      ).toBeNull();
    });
  });

  it('should show the placeholder when the image proxy fails', async () => {
    const requestBlob = vi.fn().mockRejectedValue(new Error('404'));
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue(sampleProducts),
      },
      requestBlob,
    });

    const { container } = renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await within(container).findByText('Test Product');
    await waitFor(() => {
      expect(requestBlob).toHaveBeenCalledWith('/products/ol_product_abc123/images/0');
    });
    const thumbnails = Array.from(container.querySelectorAll('.product-thumbnail'));
    const testProductThumb = thumbnails.find((el) => el.textContent === 'T');
    expect(testProductThumb).not.toBeUndefined();
    expect(testProductThumb?.querySelector('img')).toBeNull();
  });

  it('should render a placeholder thumbnail for products without an image', async () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue(sampleProducts),
      },
    });

    const { container } = renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await within(container).findByText('Another Product');
    const thumbnails = container.querySelectorAll('.product-thumbnail');
    expect(thumbnails.length).toBeGreaterThanOrEqual(2);
    const placeholderRow = Array.from(thumbnails).find((el) => el.textContent === 'A');
    expect(placeholderRow).not.toBeUndefined();
    expect(placeholderRow?.querySelector('img')).toBeNull();
    // A product without pictures asks the proxy for nothing.
    expect(mockApi.requestBlob).not.toHaveBeenCalledWith('/products/ol_product_def456/images/0');
  });

  it('should show empty state with a Manage connections CTA when no products exist', async () => {
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    expect(await screen.findByText('No products found')).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: 'Manage connections' });
    expect(cta).toHaveAttribute('href', '/connections');
  });

  it('should show a Clear filters CTA in the empty state when a search is active', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      route: '/products?search=nope',
    });

    expect(await screen.findByText('No products match the current filters.')).toBeInTheDocument();
    // Two "Clear filters" affordances exist (toolbar + empty-state CTA);
    // either clears everything - click the empty-state one.
    const buttons = screen.getAllByRole('button', { name: 'Clear filters' });
    await user.click(buttons[buttons.length - 1]);

    expect(await screen.findByRole('link', { name: 'Manage connections' })).toBeInTheDocument();
  });

  // ── Stock tabs (#4027) ───────────────────────────────────────────────

  it('stock tab click writes stock=out to the URL and refetches with the filter', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    const item = await findViewItem(/^Out of stock/, user);
    expect(item).not.toHaveAttribute('aria-current');
    await user.click(item);

    // URL state is asserted through its observable effect: the refetch with
    // the stock filter (MemoryRouter keeps window.location untouched).
    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ stock: 'out' }),
        PAGE,
        expect.anything(),
      );
    });
    expect(await findViewItem(/^Out of stock/, user)).toHaveAttribute('aria-current', 'true');
  });

  it('renders the stock views and the tax-rate view with probe counts, Oversold included', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    const menu = await openViewsMenu();
    const names = Array.from(menu.querySelectorAll('.sv-menu__name'), (node) => node.textContent);
    expect(names.slice(0, 5)).toEqual([
      'All products',
      'Out of stock',
      'Low stock',
      'Oversold',
      'No tax rate',
    ]);
    await waitFor(() => {
      expect(within(menu).getByRole('button', { name: /^Oversold/ })).toHaveTextContent('2');
    });
  });

  it('counts the KPI and per-connection probes through /products/count, never a limit:1 list read (#4027)', async () => {
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const count = vi.fn().mockResolvedValue({ total: 2 });
    const mockApi = createMockApiClient({
      products: { list, count },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    const menu = await openViewsMenu();
    await waitFor(() => {
      expect(within(menu).getByRole('button', { name: /^Oversold/ })).toHaveTextContent('2');
    });
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({ stock: 'oversold' }),
      expect.anything(),
    );
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({ unlistedOn: ['conn_allegro'] }),
      expect.anything(),
    );
    expect(list.mock.calls.some(([, pagination]) => pagination?.limit === 1)).toBe(false);
  });

  // ── Header and toolbar (#4558) ─────────────────────────────────────

  it('shows the title alone: no description, no Needs a look row, no guide button, and keeps the Cost prices link', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    expect(screen.getByRole('heading', { level: 2, name: 'Products' })).toBeInTheDocument();
    expect(screen.queryByText(/Catalogue cockpit/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /listing gaps/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('products-open-cost-prices')).toHaveAttribute('href', '/products/cost-prices');
    expect(screen.queryByRole('button', { name: 'How does it work?' })).not.toBeInTheDocument();
    // The former dropdowns moved into the Filters panel; the count lives in the pagination.
    expect(screen.queryByRole('button', { name: /^Listings/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+ results?$/)).not.toBeInTheDocument();
  });

  it('leaves the listings filter out of the panel when no OfferCreator connection exists', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByTestId('products-filter-toggle'));
    expect(screen.queryByRole('radio', { name: 'Unlisted on any marketplace' })).not.toBeInTheDocument();
  });

  it('the stock filter in the panel writes stock=out and counts on the Filters button', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByTestId('products-filter-toggle'));
    await user.click(await screen.findByRole('radio', { name: /^Out of stock/ }));

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ stock: 'out' }),
        PAGE,
        expect.anything(),
      );
    });
    expect(screen.getByTestId('products-filter-toggle')).toHaveTextContent('1');
  });

  it('"On any marketplace" toggles unlistedOn with all OfferCreator connection ids', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({
      products: { list },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByTestId('products-filter-toggle'));
    await user.click(await screen.findByRole('radio', { name: /^Unlisted on any marketplace/ }));

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ unlistedOn: ['conn_allegro'] }),
        PAGE,
        expect.anything(),
      );
    });
  });

  it('"Never checked" in the tax group filters by taxRateState=not-checked', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const shopConnection = {
      id: 'conn_presta',
      name: 'My shop',
      status: 'active',
      platformType: 'prestashop',
      supportedCapabilities: ['ProductMaster'],
    } as const;
    const mockApi = createMockApiClient({
      products: { list },
      connections: { list: vi.fn().mockResolvedValue([shopConnection]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByTestId('products-filter-toggle'));
    await user.click(await screen.findByRole('radio', { name: /^Never checked/ }));

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ taxRateState: 'not-checked' }),
        PAGE,
        expect.anything(),
      );
    });
  });

  // ── Deleted-at-source badge + filter (#2447) ──────────────────────

  it('renders a "some deleted" warning badge for a partially-stale product and none for a live one', async () => {
    const products: PaginatedProducts = {
      ...sampleProducts,
      items: [
        { ...sampleProducts.items[0], variantCount: 3, staleVariantCount: 1 },
        sampleProducts.items[1],
      ],
    };
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(products) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    // #4526 - a warning triangle; its name carries the words, the panel explains them.
    const mark = screen.getByRole('button', { name: '1 of 3 variants deleted at source' });
    // Pinned to the thumbnail's corner, not beside the name.
    expect(mark.closest('.products-thumb__badge')).not.toBeNull();
    expect(mark.closest('.products-name-row')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deleted at source' })).toBeNull();
  });

  it('renders an "all deleted" error badge for a fully-stale product', async () => {
    const products: PaginatedProducts = {
      ...sampleProducts,
      items: [
        { ...sampleProducts.items[0], variantCount: 2, staleVariantCount: 2 },
        sampleProducts.items[1],
      ],
    };
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(products) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    expect(screen.getByRole('button', { name: 'Deleted at source' }).closest('.products-thumb__badge')).not.toBeNull();
  });

  it('pins the deleted-at-source mark to the card thumbnail on a phone', async () => {
    const { restore } = mockMobileViewport();
    try {
      const products: PaginatedProducts = {
        ...sampleProducts,
        items: [{ ...sampleProducts.items[0], variantCount: 2, staleVariantCount: 2 }],
      };
      renderWithProviders(<ProductsListPage />, {
        apiClient: createMockApiClient({ products: { list: vi.fn().mockResolvedValue(products) } }),
      });

      await screen.findByText('Test Product');
      const card = screen.getByTestId('stock-list-row-SKU-001');
      expect(within(card).getByRole('button', { name: 'Deleted at source' }).closest('.products-thumb__badge')).not.toBeNull();
    } finally {
      restore();
    }
  });

  // ── Toolbar, Filters panel and pills (#4027) ────────────────────────

  it('"Hide products deleted at source" in the Filters panel toggles hideFullyStale', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByTestId('products-filter-toggle'));
    const check = await screen.findByRole('checkbox', { name: /Hide products deleted at source/ });
    expect(check).not.toBeChecked();
    await user.click(check);

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ hideFullyStale: true }),
        PAGE,
        expect.anything(),
      );
    });
    expect(screen.getByRole('checkbox', { name: /Hide products deleted at source/ })).toBeChecked();
  });

  it('the Listings filter writes a single connection id', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({
      products: { list },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByTestId('products-filter-toggle'));
    await user.click(await screen.findByRole('radio', { name: /^Unlisted on My Allegro/ }));

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ unlistedOn: ['conn_allegro'] }),
        PAGE,
        expect.anything(),
      );
    });
  });

  it('shows applied filters, stock included, as pills and Clear all clears them all', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      route: '/products?stock=low&hideStale=1',
    });

    await screen.findByText('Test Product');
    expect(screen.getByText('Deleted at source')).toBeInTheDocument();
    expect(screen.getByTestId('products-filter-toggle')).toHaveTextContent('2');
    await user.click(screen.getByRole('button', { name: 'Clear all' }));

    await waitFor(() => {
      const tableCalls = list.mock.calls.filter(([, pagination, sort]) => pagination?.limit === PAGE.limit && sort !== undefined);
      const last = tableCalls[tableCalls.length - 1]?.[0] as Record<string, unknown> | undefined;
      expect(last?.stock).toBeUndefined();
      expect(last?.hideFullyStale).toBeUndefined();
    });
    expect(screen.queryByText('Deleted at source')).not.toBeInTheDocument();
  });

  it('has no Sort menu: the Product header SKU button writes sort=sku asc', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    expect(screen.queryByRole('button', { name: 'Sort products' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^SKU/ }));

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(expect.anything(), PAGE, { field: 'sku', dir: 'asc' });
    });
  });

  // ── Server-side sorting (#1720) ─────────────────────────────────────

  it('clicking a sortable header writes sort/dir URL params and refetches', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = vi.fn().mockResolvedValue(sampleProducts);
    const mockApi = createMockApiClient({ products: { list } });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    // Header buttons carry the sort indicator glyph - match by prefix.
    await user.click(screen.getByRole('button', { name: /^Stock/ }));

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(expect.anything(), PAGE, { field: 'stock', dir: 'asc' });
    });

    // Re-clicking the active column flips the direction.
    await user.click(screen.getByRole('button', { name: /^Stock/ }));
    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(expect.anything(), PAGE, { field: 'stock', dir: 'desc' });
    });
  });

  it('should fold the master count into the one stock hover card, never a second trigger', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: {
        list: vi.fn().mockResolvedValue({
          ...sampleProducts,
          items: [{ ...sampleProducts.items[0]!, totalAvailable: 40, availableToPromise: 3, atpProvenance: 'computed' }],
        }),
      },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    const cell = screen.getByTestId('stock-list-cell-SKU-001');
    expect(cell).toHaveTextContent(/^3$/);
    expect(within(cell).getAllByRole('button')).toHaveLength(1);
    await user.hover(within(cell).getByRole('button', { name: '3 pcs, Low stock' }));
    const panel = await screen.findByRole('region', { name: '3 pcs, Low stock' });
    expect(within(panel).getByText('In the master system').nextSibling).toHaveTextContent('40 pcs');
    expect(panel).toHaveTextContent('On hand is what is left after reservations and the safety buffer.');
    expect(within(panel).getByText('yellow: at the threshold or below').closest('li')).toHaveAttribute('data-current', 'true');
  });

  it('should give a mobile card the same row and cell test ids as the desktop row, and a bare stock number', async () => {
    const { restore } = mockMobileViewport();
    try {
      const mockApi = createMockApiClient({
        products: {
          list: vi.fn().mockResolvedValue({
            ...sampleProducts,
            items: [
              { ...sampleProducts.items[0]!, totalAvailable: 40, availableToPromise: 3, atpProvenance: 'computed' },
              { ...sampleProducts.items[1]!, totalAvailable: 0, availableToPromise: null, atpProvenance: 'unknown' },
            ],
          }),
        },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      await screen.findByText('Test Product');
      expect(screen.getByTestId('stock-list-cards')).toBeInTheDocument();
      const card = screen.getByTestId('stock-list-row-SKU-001');
      const stock = within(card).getByTestId('stock-list-cell-SKU-001');
      expect(stock).toHaveTextContent(/^3$/);
      expect(within(stock).getByRole('button', { name: '3 pcs, Low stock' })).toHaveAttribute('data-tone', 'low');
      const unknownCard = screen.getByTestId('stock-list-row-ol_product_def456');
      expect(within(unknownCard).getByTestId('stock-list-cell-ol_product_def456')).toHaveTextContent('Not known');
    } finally {
      restore();
    }
  });

  // ── Product peek (#4027) ────────────────────────────────────────────

  it('opens the product peek from the arrow column and loads its detail only then', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const getById = vi.fn().mockResolvedValue(null);
    const inventoryList = vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts), getById },
      inventory: { list: inventoryList },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    // Closed: the detail's own queries never fire.
    expect(getById).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Open details for Test Product' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1 of 2')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open product' })).toHaveAttribute(
      'href',
      '/products/ol_product_abc123',
    );
    await waitFor(() => { expect(getById).toHaveBeenCalledWith('ol_product_abc123'); });

    // j walks to the next product without closing.
    await user.keyboard('j');
    expect(await within(dialog).findByText('2 of 2')).toBeInTheDocument();
  });

  it('opens the product peek from a mobile card', async () => {
    const { restore } = mockMobileViewport();
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const mockApi = createMockApiClient({
        products: { list: vi.fn().mockResolvedValue(sampleProducts), getById: vi.fn().mockResolvedValue(null) },
        inventory: { list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }) },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      await screen.findByText('Test Product');
      await user.click(screen.getByText('Test Product'));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('1 of 2')).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  // ── Multi-select + BulkActionBar (#739) ────────────────────────────

  it('should not show the bulk action bar when no rows are selected', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    const bar = document.querySelector('.bulk-action-bar');
    expect(bar).toHaveAttribute('aria-hidden', 'true');
  });

  it('should show the bulk action bar with count when a row is selected', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Test Product');
    await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));

    expect(
      screen.getByRole('button', { name: 'Publish to Allegro (1)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '1 product selected' })).toBeInTheDocument();
  });

  it('header checkbox selects all visible rows; clicking again unselects them', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Test Product');
    const headerCheckbox = screen.getByRole('checkbox', {
      name: 'Select all visible products',
    });
    await user.click(headerCheckbox);

    expect(
      screen.getByRole('button', { name: 'Publish to Allegro (2)' }),
    ).toBeInTheDocument();

    // After selecting all, header checkbox should be "Unselect all visible"
    await user.click(
      screen.getByRole('checkbox', { name: 'Unselect all visible products' }),
    );
    const bar = document.querySelector('.bulk-action-bar');
    expect(bar).toHaveAttribute('aria-hidden', 'true');
  });

  it('Clear button empties the selection', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Test Product');
    await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));
    expect(
      screen.getByRole('button', { name: 'Publish to Allegro (1)' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    const bar = document.querySelector('.bulk-action-bar');
    expect(bar).toHaveAttribute('aria-hidden', 'true');
  });

  it('CTA navigates to the wizard with selected ids in the URL', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Test Product');
    await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Another Product' }));

    const cta = screen.getByRole('button', { name: 'Publish to Allegro (2)' });
    await user.click(cta);

    expect(navigateMock).toHaveBeenCalledTimes(1);
    const navArg = navigateMock.mock.calls[0]?.[0];
    expect(typeof navArg).toBe('string');
    if (typeof navArg !== 'string') return;
    expect(navArg.startsWith('/listings/bulk-create/wizard?productIds=')).toBe(true);
    expect(decodeURIComponent(navArg)).toContain('ol_product_abc123');
    expect(decodeURIComponent(navArg)).toContain('ol_product_def456');
    // Exactly one OfferManager connection ⇒ it is preselected in the URL (#1096).
    expect(decodeURIComponent(navArg)).toContain('connectionId=conn_allegro');
  });

  // ── Per-row "+ Create offers" CTA (#1720) ───────────────────────────

  it('row CTA deep-links the single product to the wizard when it has no offer anywhere', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    // The first product has no offer on any channel; the second has one on Allegro.
    const unlisted: PaginatedProducts = {
      ...sampleProducts,
      items: [{ ...sampleProducts.items[0], listingsCoverage: [] }, sampleProducts.items[1]],
    };
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(unlisted) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Test Product');
    // A product already on one channel gets further channels from its page, not the row.
    const ctas = await screen.findAllByRole('button', { name: '+ Publish' });
    expect(ctas).toHaveLength(1);
    await user.click(ctas[0]);

    expect(navigateMock).toHaveBeenCalledTimes(1);
    const navArg = navigateMock.mock.calls[0]?.[0] as string;
    expect(decodeURIComponent(navArg)).toContain('productIds=ol_product_abc123');
    expect(decodeURIComponent(navArg)).not.toContain('ol_product_def456');
    expect(decodeURIComponent(navArg)).toContain('connectionId=conn_allegro');
  });

  it('hides the row CTA for a genuinely-unauthorized non-demo session', async () => {
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    // Default noop session (no permissions), demoMode false ⇒ CTA hidden.
    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    expect(
      screen.queryByRole('button', { name: '+ Publish' }),
    ).not.toBeInTheDocument();
  });

  // ── Capability-gated entry point (#1096) ───────────────────────────

  it('hides the create-offers action when no OfferManager connection exists', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([]) },
    });

    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));

    // The bar still shows (Clear) but the create CTA is absent.
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Publish/ })).not.toBeInTheDocument();
  });

  it('opens the marketplace picker with 2+ OfferManager connections', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const erli = {
      id: 'conn_erli',
      name: 'My Erli',
      status: 'active',
      platformType: 'erli',
      supportedCapabilities: ['OfferManager', 'OfferCreator'],
    };
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection, erli]) },
    });

    renderWithProviders(<ProductsListPage />, {
      apiClient: mockApi,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByText('Test Product');
    await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));

    // Generic label (no single marketplace name) with 2+ connections.
    const cta = await screen.findByRole('button', { name: 'Publish products (1)' });
    await user.click(cta);

    // The unified picker modal appears (#1838); no navigation yet.
    expect(await screen.findByText('Publish products')).toBeInTheDocument();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  // ── Write-access gate on the bulk CTA (#1704) ──────────────────────

  it('hides the create-offers CTA for a genuinely-unauthorized non-demo session', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
    });

    // Default noop session (no permissions), demoMode false ⇒ CTA hidden.
    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));

    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Publish/ })).not.toBeInTheDocument();
  });

  it('renders the create-offers CTA (enabled) for a demo read-only viewer', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const mockApi = createMockApiClient({
      products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      connections: { list: vi.fn().mockResolvedValue([allegroConnection]) },
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
    });

    // No permissions but demoMode ⇒ visible-but-usable entry (the gated
    // confirm step blocks the actual write later).
    renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

    await screen.findByText('Test Product');
    await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));

    expect(
      await screen.findByRole('button', { name: 'Publish to Allegro (1)' }),
    ).toBeEnabled();
  });

  // ── Row identity: labelled SKU + shared ConnectionCell (#2092) ──────

  describe('row identity cells (#2092)', () => {
    /** The connection `sampleProducts`' first row names as its origin. */
    const prestaConnection = {
      id: 'conn_presta',
      name: 'PrestaShop Terra Store',
      status: 'active',
      platformType: 'prestashop',
      supportedCapabilities: ['ProductMaster', 'InventoryMaster'],
    } as const;

    /** The `<tr>` whose Product cell carries `name`. */
    function rowOf(name: string): HTMLElement {
      const row = screen.getByText(name).closest('tr');
      if (!row) throw new Error(`no row for ${name}`);
      return row;
    }

    function identityApi(
      overrides: Parameters<typeof createMockApiClient>[0] = {},
    ): ReturnType<typeof createMockApiClient> {
      return createMockApiClient({
        products: { list: vi.fn().mockResolvedValue(sampleProducts) },
        connections: { list: vi.fn().mockResolvedValue([allegroConnection, prestaConnection]) },
        ...overrides,
      });
    }

    it('shows the bare SKU under the name, mono, with no "SKU:" label', async () => {
      renderWithProviders(<ProductsListPage />, { apiClient: identityApi() });

      await screen.findByText('Test Product');
      const sku = within(rowOf('Test Product')).getByTestId('product-sku-line-ol_product_abc123');
      // The value carries the mono treatment (and, inside a table cell, its
      // 20ch ellipsis), so the full value rides in its `title`.
      expect(sku).toHaveClass('mono-text');
      expect(sku).toHaveAttribute('title', 'SKU-001');
      expect(sku.parentElement?.textContent).toBe('SKU-001');
      expect(within(rowOf('Test Product')).queryByText(/SKU:/)).toBeNull();
    });

    it('moves the SKU out from under the name when the Columns panel gives it its own column', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      try {
        renderWithProviders(<ProductsListPage />, { apiClient: identityApi() });

        await screen.findByText('Test Product');
        // Not a column by default: it sits under the name.
        expect(screen.queryByRole('columnheader', { name: /^SKU$/ })).toBeNull();
        expect(within(rowOf('Test Product')).getByTestId('product-sku-line-ol_product_abc123')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /Columns & sort/ }));
        await user.click(await screen.findByRole('button', { name: 'Show field SKU' }));

        await waitFor(() => {
          expect(within(rowOf('Test Product')).queryByTestId('product-sku-line-ol_product_abc123')).toBeNull();
        });
        expect(within(rowOf('Test Product')).getByText('SKU-001')).toHaveClass('products-sku-cell');

        await user.click(screen.getByRole('button', { name: 'Hide field SKU' }));
        await waitFor(() => {
          expect(within(rowOf('Test Product')).getByTestId('product-sku-line-ol_product_abc123')).toBeInTheDocument();
        });
      } finally {
        window.localStorage.clear();
      }
    });

    it('renders no EAN on the row, even for a single-variant product that has one', async () => {
      // The decided case, not a deferral: EAN lives on the variant, so a product
      // row could only ever carry one when the product resolves to a single
      // variant — which is precisely this fixture.
      const withEan = {
        ...sampleProducts,
        items: [
          {
            ...sampleProducts.items[0]!,
            variantCount: 1,
            variants: [
              {
                id: 'ol_variant_only',
                productId: 'ol_product_abc123',
                sku: 'SKU-001',
                attributes: null,
                ean: '5901234123457',
                gtin: null,
                price: 29.99,
                createdAt: '2026-01-15T10:00:00.000Z',
                updatedAt: '2026-01-15T10:00:00.000Z',
              },
            ],
          },
        ],
        total: 1,
      };
      renderWithProviders(<ProductsListPage />, {
        apiClient: identityApi({ products: { list: vi.fn().mockResolvedValue(withEan) } }),
      });

      await screen.findByText('Test Product');
      const row = rowOf('Test Product');
      expect(within(row).queryByText('5901234123457')).toBeNull();
      expect(within(row).queryByText(/EAN/i)).toBeNull();
    });

    it('renders no identifier line at all for a product with no SKU (never "-")', async () => {
      renderWithProviders(<ProductsListPage />, { apiClient: identityApi() });

      // The second fixture product has `sku: null`.
      await screen.findByText('Another Product');
      const row = rowOf('Another Product');
      expect(within(row).queryByTestId('product-sku-line-ol_product_def456')).toBeNull();
      // Scoped to the name cell's sub-line: `.mono-text` is not SKU-specific —
      // `CopyableId` emits it too, so an unscoped query would pass here only
      // because this fixture happens to carry no `externalIds` and therefore no
      // Source `ConnectionCell`.
      expect(row.querySelector('.products-cell-sub .mono-text')).toBeNull();
    });

    it('renders the Source column as the shared ConnectionCell with the channel pill as its adornment', async () => {
      const { container } = renderWithProviders(<ProductsListPage />, {
        apiClient: identityApi(),
      });

      await screen.findByText('Test Product');
      const cell = await waitFor(() => {
        const found = container.querySelector('.connection-cell') as HTMLElement | null;
        expect(found).not.toBeNull();
        return found!;
      });

      // Products passes the channel (Listings passes none, Shipments a carrier
      // dot), and since #3670 channel and name are ONE link, never a pill
      // beside a separate name link.
      const chip = cell.querySelector('.connection-chip');
      expect(chip).not.toBeNull();
      expect(chip).toHaveAttribute('data-channel', 'prestashop');
      // #4232: the name leads the face; the integration slides out.
      expect(chip!.querySelector('.connection-chip__face')).toHaveTextContent('PrestaShop Terra Store');
      expect(chip!.querySelector('.connection-chip__reveal')).toHaveTextContent('PrestaShop');
      expect(within(cell).getAllByRole('link')).toHaveLength(1);

      expect(within(cell).getByRole('link', { name: 'PrestaShop Terra Store, PrestaShop' })).toHaveAttribute(
        'href',
        '/connections/conn_presta',
      );
      // #4526: the chip names the connection, so no copyable id under it.
      expect(within(cell).queryByText('conn_presta')).toBeNull();
      expect(within(cell).queryByRole('button', { name: /Copy connection ID/ })).toBeNull();
    });

    it('resolves connections from the batched page read, never one request per row', async () => {
      // Asserted as "does not scale with row count" rather than "called exactly
      // once": the page already double-mounts the shared connections query
      // (`OfferProductPickerModal` renders only inside the loaded-items branch,
      // so its observer joins after the list settles). That is pre-existing and
      // row-count-independent, which is the property this AC is about.
      async function renderWith(
        items: PaginatedProducts['items'],
      ): Promise<{ listCalls: number; getByIdCalls: number }> {
        const connectionsList = vi
          .fn()
          .mockResolvedValue([allegroConnection, prestaConnection]);
        const getById = vi.fn();
        renderWithProviders(<ProductsListPage />, {
          apiClient: createMockApiClient({
            products: {
              list: vi.fn().mockResolvedValue({ ...sampleProducts, items, total: items.length }),
            },
            connections: { list: connectionsList, getById },
          }),
        });
        await screen.findAllByText('PrestaShop Terra Store');
        return { listCalls: connectionsList.mock.calls.length, getByIdCalls: getById.mock.calls.length };
      }

      const one = await renderWith([sampleProducts.items[0]!]);
      cleanup();
      // Three rows: two share conn_presta, the third names a connection that is
      // gone — the shapes that would each trigger their own fetch per row.
      const three = await renderWith([
        sampleProducts.items[0]!,
        {
          ...sampleProducts.items[1]!,
          externalIds: [
            { externalId: '56', platformType: 'prestashop', connectionId: 'conn_presta' },
          ],
        },
        {
          ...sampleProducts.items[0]!,
          id: 'ol_product_ghi789',
          name: 'Third Product',
          externalIds: [{ externalId: '9', platformType: 'erli', connectionId: 'conn_deleted' }],
        },
      ]);

      expect(three.listCalls).toBe(one.listCalls);
      expect(one.getByIdCalls).toBe(0);
      expect(three.getByIdCalls).toBe(0);
    });

    it('shows the connection loading state rather than Unknown on a cold load', async () => {
      // The `loading` half of ConnectionCell's caller contract: the page must
      // coalesce a map miss to `null`, so without forwarding the batched query's
      // loading state every row would read "Unknown" until it settles.
      const { container } = renderWithProviders(<ProductsListPage />, {
        apiClient: createMockApiClient({
          products: { list: vi.fn().mockResolvedValue(sampleProducts) },
          connections: { list: vi.fn().mockReturnValue(new Promise(() => {})) },
        }),
      });

      await screen.findByText('Test Product');
      await waitFor(() => {
        expect(container.querySelector('.connection-cell [aria-busy="true"]')).not.toBeNull();
      });
      expect(screen.queryByText('Unknown')).toBeNull();
    });

    it('renders Unknown for a deleted source connection without falling back to a per-row fetch', async () => {
      // The `?? null` half: `Map.get()` misses with `undefined`, which the cell
      // reads as "resolve it yourself" and would turn back into one request per
      // row. Resolved-but-absent must render Unknown and fetch nothing.
      const getById = vi.fn();
      const { container } = renderWithProviders(<ProductsListPage />, {
        apiClient: createMockApiClient({
          products: { list: vi.fn().mockResolvedValue(sampleProducts) },
          connections: { list: vi.fn().mockResolvedValue([allegroConnection]), getById },
        }),
      });

      await screen.findByText('Test Product');
      const cell = await waitFor(() => {
        const found = container.querySelector('.connection-cell') as HTMLElement | null;
        expect(found).not.toBeNull();
        return found!;
      });
      await waitFor(() => {
        expect(within(cell).getByText('Unknown')).toBeInTheDocument();
      });
      expect(getById).not.toHaveBeenCalled();
      // The pill still resolves: its platformType is on the product's own
      // external-id row, not on the connection the page could not find.
      expect(cell.querySelector('.connection-chip__reveal')).toHaveTextContent('PrestaShop');
    });

    it('renders erli and woocommerce source pills through the plugin registry, not the lowercase slug', async () => {
      const erliConnection = {
        id: 'conn_erli',
        name: 'My Erli',
        status: 'active',
        platformType: 'erli',
        supportedCapabilities: ['OfferManager', 'OfferCreator'],
      } as const;
      const wooConnection = {
        id: 'conn_woo',
        name: 'My WooCommerce',
        status: 'active',
        platformType: 'woocommerce',
        supportedCapabilities: ['ProductPublisher'],
      } as const;
      const products = {
        ...sampleProducts,
        items: [
          {
            ...sampleProducts.items[0]!,
            externalIds: [
              { externalId: '1', platformType: 'erli', connectionId: 'conn_erli' },
            ],
          },
          {
            ...sampleProducts.items[1]!,
            externalIds: [
              { externalId: '2', platformType: 'woocommerce', connectionId: 'conn_woo' },
            ],
          },
        ],
        total: 2,
      };
      const { container } = renderWithProviders(<ProductsListPage />, {
        apiClient: createMockApiClient({
          products: { list: vi.fn().mockResolvedValue(products) },
          connections: { list: vi.fn().mockResolvedValue([erliConnection, wooConnection]) },
        }),
      });

      await screen.findByText('Test Product');
      const pills = await waitFor(() => {
        const found = Array.from(
          container.querySelectorAll('.connection-cell .connection-chip'),
        );
        expect(found).toHaveLength(2);
        return found;
      });
      // Brand-coloured pills (the `data-channel` hook) with registry labels.
      expect(pills[0]).toHaveAttribute('data-channel', 'erli');
      expect(pills[0]).toHaveTextContent('Erli');
      expect(pills[1]).toHaveAttribute('data-channel', 'woocommerce');
      expect(pills[1]).toHaveTextContent('WooCommerce');
      // Never the raw slug the pre-#2088 inline maps fell back to.
      expect(pills[0]?.textContent).not.toBe('erli');
      expect(pills[1]?.textContent).not.toBe('woocommerce');
    });

    it('keeps the Source column hidden below 1024px, not 768px', async () => {
      renderWithProviders(<ProductsListPage />, { apiClient: identityApi() });

      await screen.findByText('Test Product');
      const header = screen.getByRole('columnheader', { name: 'Source' });
      // `hideBelow` is a class, so the breakpoint is assertable. Lowering it to
      // 768 was rejected in #1996: it would keep the column only behind
      // horizontal scroll. The tablet relocation is #2094 (S8).
      expect(header).toHaveClass('data-table__cell--hide-below-1024');
      expect(header.className).not.toMatch(/hide-below-768/);
    });

    it('folds the connection into the Product cell so 768px does not lose it (#2094)', async () => {
      const { container } = renderWithProviders(<ProductsListPage />, {
        apiClient: identityApi(),
      });

      await screen.findByText('Test Product');

      // The fold lives INSIDE the identity cell, not beside it: a product's
      // source connection is that column's own subject.
      const fold = container.querySelector('.product-row .conn-fold');
      expect(fold).not.toBeNull();

      const foldEl = fold as HTMLElement;
      // One line: the same channel chip the desktop cell renders on this page.
      expect(foldEl.querySelector('.connection-chip')).not.toBeNull();
      expect(within(foldEl).getByRole('link', { name: 'PrestaShop Terra Store, PrestaShop' })).toBeInTheDocument();

      // Deliberately NO copyable id: copying is a hover affordance and there is
      // no hover on touch, so the tablet form answers "which connection", not
      // "give me its id".
      expect(foldEl.querySelector('.copyable-id')).toBeNull();
      expect(within(foldEl).queryByRole('button')).toBeNull();

      // Which surface is visible is a CSS decision — both are in the DOM under
      // jsdom, and `display: none` is what keeps exactly one exposed (including
      // to a screen reader) at any real width.
      expect(container.querySelector('.connection-cell')).not.toBeNull();
    });

    it('carries the page-scoped table class the row-anchoring rule matches on', async () => {
      // `.products-table td { vertical-align: top }` is a DESCENDANT match on the
      // container (DataTable hardcodes the <table> class), so losing this
      // className silently reverts every cell to `middle` against the taller
      // Stock / Listings / money stacks.
      const { container } = renderWithProviders(<ProductsListPage />, {
        apiClient: identityApi(),
      });

      await screen.findByText('Test Product');
      expect(container.querySelector('.data-table__container.products-table')).not.toBeNull();
    });

    it('shows the bare card SKU too and keeps the card free of the shared cell', async () => {
      // The card hosts no `ConnectionCell` - the Source column does not render at
      // card width - but it DOES carry the SKU, bare like the desktop sub-line.
      // Pinned separately from the desktop assertions above because checking
      // one surface and generalising is how #2090 shipped a bug.
      const viewport = mockMobileViewport();
      try {
        const { container } = renderWithProviders(<ProductsListPage />, {
          apiClient: identityApi(),
        });

        await screen.findByText('Test Product');
        expect(container.querySelector('.connection-cell')).toBeNull();
        const title = container.querySelector('.data-table__card-title') as HTMLElement;
        expect(title).not.toBeNull();
        // No `rowHref` on this table, so the card title is not wrapped in the
        // row link — the premise that would make hosting a cell here legal.
        expect(title.closest('a')).toBeNull();

        const subtitle = container.querySelector('.data-table__card-subtitle');
        expect(subtitle?.textContent).toBe('SKU-001');
        expect(subtitle?.querySelector('.mono-text')?.textContent).toBe('SKU-001');
      } finally {
        viewport.restore();
      }
    });
  });

  /**
   * The two-stage total (#2947). Both properties are acceptance criteria of
   * the epic, and both are about what the page does when the count is NOT
   * there: the rows must still be, and the missing number must never be
   * rendered as a zero.
   */
  describe('two-stage total (#2947)', () => {
    // A page reported FULL, so the rows imply no exact total and the count is
    // genuinely needed - a short page would answer it without a request.
    const fullPage = { items: sampleProducts.items.slice(0, 1), limit: 1, offset: 0 };

    it('renders its rows while the count is still in flight', async () => {
      const mockApi = createMockApiClient({
        products: {
          listRows: vi.fn().mockResolvedValue(fullPage),
          count: vi.fn().mockReturnValue(new Promise(() => {})),
        },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      expect(await screen.findByText('Test Product')).toBeInTheDocument();
      expect(screen.getAllByText(/Showing 1/).length).toBeGreaterThan(0);
    });

    it('keeps the placeholder when the count FAILS, and never renders it as 0', async () => {
      const mockApi = createMockApiClient({
        products: {
          listRows: vi.fn().mockResolvedValue(fullPage),
          count: vi.fn().mockRejectedValue(new Error('count blew up')),
        },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      expect(await screen.findByText('Test Product')).toBeInTheDocument();
      // A failed read must not become a positive claim that nothing matched.
      expect(await screen.findByTitle(/could not be loaded/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Showing 1/).length).toBeGreaterThan(0);
    });
  });

  describe('the two-stage total on a deep link (#2957 review round 4)', () => {
    it('claims no floor from a URL offset before a single row has loaded', async () => {
      // `?offset=100` with the rows still in flight. The results count renders
      // ABOVE the loading branch, so an ungated floor reads `100+` - a positive claim
      // about the operator's catalogue computed entirely from the URL. The four
      // call-site gates are the fix; `formatPaginatedTotal(null, null)` is only
      // the helper beneath them, and reverting all four leaves every other
      // products test green.
      const mockApi = createMockApiClient({
        products: {
          listRows: vi.fn().mockReturnValue(new Promise(() => {})),
          count: vi.fn().mockReturnValue(new Promise(() => {})),
        },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi, route: '/products?offset=100' });

      expect(await findViewItem(/^All products/)).toBeInTheDocument();
      expect(screen.queryByText(/100\+/)).not.toBeInTheDocument();
    });
  });

  // ── Saved views (#4241) ──────────────────────────────────────────────

  describe('saved views', () => {
    it('opens on the All products view', async () => {
      const mockApi = createMockApiClient({
        products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      await screen.findByText('Test Product');
      expect(await findViewItem(/^All products/)).toHaveAttribute(
        'aria-current',
        'true',
      );
    });

    it('reads the sort a link written in the old two-param spelling, and keeps it', async () => {
      const list = vi.fn().mockResolvedValue(sampleProducts);
      const mockApi = createMockApiClient({ products: { list } });

      renderWithProviders(<ProductsListPage />, {
        apiClient: mockApi,
        route: '/products?sort=name&dir=desc',
      });

      await screen.findByText('Test Product');
      await waitFor(() => {
        const sorted = list.mock.calls.filter((call) => call[2] !== undefined);
        expect(sorted.at(-1)?.[2]).toEqual({ field: 'name', dir: 'desc' });
      });
    });

    it('reads the sort in the engine spelling', async () => {
      const list = vi.fn().mockResolvedValue(sampleProducts);
      const mockApi = createMockApiClient({ products: { list } });

      renderWithProviders(<ProductsListPage />, {
        apiClient: mockApi,
        route: '/products?sort=price:asc',
      });

      await screen.findByText('Test Product');
      expect(list).toHaveBeenCalledWith(expect.anything(), PAGE, { field: 'price', dir: 'asc' });
    });

    it('hides a column that the view drops', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const mockApi = createMockApiClient({
        products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      await screen.findByText('Test Product');
      expect(screen.getByRole('columnheader', { name: 'Listings' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Columns & sort/ }));
      await user.click(await screen.findByRole('button', { name: 'Hide field Listings' }));
      await user.click(screen.getAllByRole('button', { name: 'Done' })[0]);

      await waitFor(() => {
        expect(screen.queryByRole('columnheader', { name: 'Listings' })).not.toBeInTheDocument();
      });
    });

    it('clears the selection when another view is opened', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const mockApi = createMockApiClient({
        products: { list: vi.fn().mockResolvedValue(sampleProducts) },
      });

      renderWithProviders(<ProductsListPage />, { apiClient: mockApi });

      await screen.findByText('Test Product');
      await user.click(screen.getByRole('checkbox', { name: 'Select Test Product' }));
      expect(screen.getByRole('checkbox', { name: 'Unselect Test Product' })).toBeChecked();

      await pickView(/^Low stock/, user);

      await waitFor(() => {
        expect(screen.getByRole('checkbox', { name: 'Select Test Product' })).not.toBeChecked();
      });
    });
  });

  describe('bundles (#3624)', () => {
    const base = {
      description: null,
      images: null,
      currency: 'PLN',
      createdAt: '2026-01-15T10:00:00.000Z',
      updatedAt: '2026-01-15T10:00:00.000Z',
      totalAvailable: 0,
      totalReserved: 0,
      variantCount: 1,
      listingsCoverage: [],
    };
    const bundlePage: PaginatedProducts = {
      items: [
        {
          ...base,
          id: 'p-set',
          name: 'Zestaw poranny',
          sku: 'ZES-PORANNY',
          price: 64.99,
          availableToPromise: 1,
          atpProvenance: 'computed',
          bundle: {
            variantId: 'v-set',
            componentCount: 2,
            limitedBy: { variantId: 'v-spoon', name: 'Lyzeczka do kawy', sku: 'LYZ-KAW' },
            unknownComponent: null,
          },
        },
        {
          ...base,
          id: 'p-brew',
          name: 'Zestaw do parzenia',
          sku: 'ZES-PARZENIE',
          price: 139,
          availableToPromise: null,
          atpProvenance: 'unknown',
          bundle: {
            variantId: 'v-brew',
            componentCount: 2,
            limitedBy: null,
            unknownComponent: { variantId: 'v-press', name: 'Zaparzacz', sku: 'ZAP-FP-800' },
          },
        },
        {
          ...base,
          id: 'p-coffee',
          name: 'Kawa ziarnista',
          sku: 'KAW-250-ETI',
          price: 34.99,
          availableToPromise: 128,
          atpProvenance: 'computed',
          bundle: null,
          usedInBundlesCount: 2,
        },
      ],
      total: 3,
      limit: 20,
      offset: 0,
    };

    function mountBundles(
      route = '/products',
      scope: 'products' | 'bundles' = 'bundles',
    ): ReturnType<typeof createMockApiClient> {
      const mockApi = createMockApiClient({
        products: {
          list: vi.fn().mockResolvedValue(bundlePage),
          listRows: vi.fn().mockResolvedValue({ items: bundlePage.items, limit: 20, offset: 0 }),
          count: vi.fn().mockResolvedValue({ total: 3 }),
        },
      });
      renderWithProviders(<ProductsListPage scope={scope} />, {
        apiClient: mockApi,
        route,
        sessionAdapter: createAuthenticatedSessionAdapter(),
      });
      return mockApi;
    }

    it('should not tag a component product with the bundles it is part of (#4558)', async () => {
      mountBundles('/products', 'products');
      expect(await screen.findByText('Kawa ziarnista')).toBeInTheDocument();
      expect(screen.queryByTestId('product-used-in-bundles-KAW-250-ETI')).not.toBeInTheDocument();
    });

    it('should mark a bundle, show its availability and name the component that limits it', async () => {
      mountBundles();
      expect(await screen.findByTestId('bundle-list-available-ZES-PORANNY')).toHaveTextContent('1 set');
      expect(screen.getByTestId('bundle-list-limiting-ZES-PORANNY')).toHaveTextContent(
        'limited by: Lyzeczka do kawy',
      );
      // The repeated "calculated from components" tag moved out of the name cell.
      expect(screen.queryByTestId('bundle-list-derived-ZES-PORANNY')).toBeNull();
      // The make-a-bundle action lives on the product page, not on the row.
      expect(screen.queryByTestId('bundle-list-make-bundle-KAW-250-ETI')).toBeNull();
      expect(screen.queryByTestId('bundle-list-show-composition-ZES-PORANNY')).toBeNull();
    });

    it('should give an unknown bundle one state and one sentence of reason, never a zero', async () => {
      mountBundles();
      expect(await screen.findByTestId('bundle-list-reason-badge-ZES-PARZENIE')).toHaveTextContent(
        'Availability unknown',
      );
      expect(screen.getByTestId('bundle-list-reason-ZES-PARZENIE')).toHaveTextContent(
        'the stock of Zaparzacz is not known',
      );
      expect(screen.queryByTestId('bundle-list-available-ZES-PARZENIE')).toBeNull();
    });

    it('should list everything except bundles on the products page, whatever the URL says', async () => {
      const mockApi = mountBundles('/products?bundles=only', 'products');
      await waitFor(() => {
        expect(mockApi.products.listRows).toHaveBeenCalledWith(
          expect.objectContaining({ bundles: 'exclude' }),
          expect.anything(),
          expect.anything(),
        );
      });
      expect(mockApi.products.listRows).not.toHaveBeenCalledWith(
        expect.objectContaining({ bundles: 'only' }),
        expect.anything(),
        expect.anything(),
      );
      expect(screen.queryByTestId('bundle-list-new-bundle')).not.toBeInTheDocument();
    });

    it('should list bundles only in the bundles scope', async () => {
      const mockApi = mountBundles();
      await waitFor(() => {
        expect(mockApi.products.listRows).toHaveBeenCalledWith(
          expect.objectContaining({ bundles: 'only' }),
          expect.anything(),
          expect.anything(),
        );
      });
      expect(screen.getByTestId('bundle-list-new-bundle')).toHaveAttribute('href', '/products/bundles/new');
    });

    it('should label the column Bundle and drop the per-row bundle tag and the sync action (#4559)', async () => {
      mountBundles();
      const table = await screen.findByTestId('stock-list-table');
      expect(within(table).getByRole('button', { name: /^Bundle/ })).toBeInTheDocument();
      expect(within(table).queryByRole('button', { name: /^Product/ })).toBeNull();
      const row = screen.getByTestId('stock-list-row-ZES-PORANNY');
      expect(row.querySelector('.cx-tag')).toBeNull();
      expect(screen.queryByTestId('bundle-list-restock-chip')).toBeNull();
      expect(screen.queryByTestId('products-sync-now')).toBeNull();
    });

    it('should explain bundles and offer a first one when the bundle view is empty', async () => {
      const mockApi = createMockApiClient({
        products: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
          listRows: vi.fn().mockResolvedValue({ items: [], limit: 20, offset: 0 }),
          count: vi.fn().mockResolvedValue({ total: 0 }),
        },
      });
      renderWithProviders(<ProductsListPage scope="bundles" />, {
        apiClient: mockApi,
        sessionAdapter: createAuthenticatedSessionAdapter(),
      });
      expect(await screen.findByText('You have no bundles yet')).toBeInTheDocument();
      expect(screen.getByTestId('bundle-list-empty-create')).toHaveAttribute('href', '/products/bundles/new');
      expect(screen.getByTestId('bundle-list-empty-guide')).toHaveAttribute(
        'href',
        '/help?from=%2Fproducts%2Fbundles',
      );
    });

    it('should show a viewer the same list with New bundle disabled and the reason on screen', async () => {
      const mockApi = createMockApiClient({
        products: {
          list: vi.fn().mockResolvedValue(bundlePage),
          listRows: vi.fn().mockResolvedValue({ items: bundlePage.items, limit: 20, offset: 0 }),
          count: vi.fn().mockResolvedValue({ total: 3 }),
        },
      });
      renderWithProviders(<ProductsListPage scope="bundles" />, {
        apiClient: mockApi,
        sessionAdapter: createAuthenticatedSessionAdapter({
          id: 'u',
          username: 'viewer',
          email: null,
          role: 'viewer',
          permissions: ['products:read'],
          analyticsConsent: true,
        }),
      });
      expect(await screen.findByTestId('bundle-list-readonly-notice')).toHaveTextContent('admin or operator role');
      expect(screen.getByTestId('bundle-list-new-bundle')).toHaveAttribute('aria-disabled', 'true');
    });
  });

  // #4462 - the operator who just added products in the shop can pull them in from here.
  describe('Sync now', () => {
    const shopConnection = {
      id: 'conn_presta',
      name: 'My PrestaShop',
      status: 'active',
      platformType: 'prestashop',
      enabledCapabilities: ['ProductMaster', 'InventoryMaster'],
      supportedCapabilities: ['ProductMaster', 'InventoryMaster'],
    };
    const wooConnection = {
      id: 'conn_woo',
      name: 'My Woo',
      status: 'active',
      platformType: 'woocommerce',
      enabledCapabilities: ['ProductMaster'],
      supportedCapabilities: ['ProductMaster'],
    };

    function renderWith(connections: unknown[], permissions?: Permission[], salesSpaces: unknown[] = [], route?: string): void {
      const mockApi = createMockApiClient({
        salesSpaces: { list: vi.fn().mockResolvedValue(salesSpaces) },
        products: { list: vi.fn().mockResolvedValue(sampleProducts) },
        connections: { list: vi.fn().mockResolvedValue(connections) },
      });
      renderWithProviders(<ProductsListPage />, {
        apiClient: mockApi,
        route,
        sessionAdapter: permissions
          ? createAuthenticatedSessionAdapter({
              id: 'u',
              username: 'viewer',
              email: null,
              role: 'viewer',
              permissions,
              analyticsConsent: true,
            })
          : createAuthenticatedSessionAdapter(),
      });
    }

    it('should open the product sync for the only shop connection when the button is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWith([allegroConnection, shopConnection]);

      await user.click(await screen.findByRole('button', { name: 'Sync now' }));

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('My PrestaShop');
      expect(within(dialog).getByRole('combobox')).toHaveValue('master.product.syncAll');
    });

    it.each([
      ['/products', false],
      ['/products?salesSpaceId=s1', true],
    ])('should offer the space filter with one space only when it is on: %s -> %s', async (route, shown) => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWith([shopConnection], undefined, [{ id: 's1', name: 'Shoes' }], route);
      await screen.findByText('Test Product');
      await user.click(screen.getByTestId('products-filter-toggle'));
      const panel = await screen.findByRole('dialog');
      const titled = (text: string): HTMLElement | null =>
        within(panel).queryByText(text, { selector: '.filter-section__title' });
      expect(titled('Source')).toBeInTheDocument();
      expect(titled('Space') !== null).toBe(shown);
    });

    it('should ask in the dialog for the space first and then for one of its shops', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWith(
        [
          { ...shopConnection, salesSpaceId: 's1' },
          { ...wooConnection, salesSpaceId: 's2' },
          { ...wooConnection, id: 'conn_woo2', name: 'Second Woo', salesSpaceId: 's2' },
          { ...allegroConnection, salesSpaceId: 's2' },
        ],
        undefined,
        [
          { id: 's1', name: 'Shoes' },
          { id: 's2', name: 'Flowers' },
        ]
      );

      await user.click(await screen.findByRole('button', { name: 'Sync now' }));
      const dialog = await screen.findByRole('dialog');
      const space = await within(dialog).findByRole('combobox', { name: 'Space' });
      const connection = within(dialog).getByRole('combobox', { name: 'Connection' });
      expect(connection).toHaveTextContent('My PrestaShop');
      expect(connection).not.toHaveTextContent('My Woo');

      await user.selectOptions(space, 'Flowers');
      expect(connection).toHaveValue('conn_woo');
      expect(connection).not.toHaveTextContent('My Allegro');
      await user.selectOptions(connection, 'Second Woo');
      expect(within(dialog).getByRole('combobox', { name: 'Job type' })).toHaveValue('master.product.syncAll');
      expect(within(dialog).getByText('Second Woo', { selector: 'strong' })).toBeInTheDocument();
    });

    it('should not render the button when no connection supplies products or stock', async () => {
      renderWith([allegroConnection, { ...shopConnection, status: 'disabled' }]);
      await screen.findByText('Test Product');
      expect(screen.queryByTestId('products-sync-now')).toBeNull();
    });

    it('should show the button disabled to a role that cannot start a sync', async () => {
      renderWith([shopConnection], ['products:read']);
      const button = await screen.findByTestId('products-sync-now');
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('title', 'You do not have permission to start a sync.');
    });
  });
});
