import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../test/test-utils';
import type { Product, ProductVariant, VariantCost } from '../../features/products/api/products.types';
import { ProductPeekBody } from './product-peek-body';

type ApiClient = ReturnType<typeof createMockApiClient>;
import { ProductPeek, type ProductPeekView } from './product-peek';

const product: Product = {
  id: 'ol_product_drill',
  name: 'Cordless Drill',
  sku: 'DRILL',
  price: 123,
  currency: 'PLN',
  description: null,
  images: null,
  createdAt: '2026-01-15T10:00:00.000Z',
  updatedAt: '2026-01-16T10:00:00.000Z',
  totalAvailable: 10,
  totalReserved: 0,
  availableToPromise: 7,
  variantCount: 2,
  taxRate: '23',
};

function variant(id: string, overrides: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id,
    productId: product.id,
    sku: `SKU-${id}`,
    attributes: { Size: id.toUpperCase() },
    ean: `590${id}`,
    gtin: null,
    price: null,
    isStale: false,
    ...overrides,
  } as ProductVariant;
}

function cost(variantId: string, netUnitCost: string | null): VariantCost {
  return { variantId, netUnitCost, costCurrency: 'PLN', costUpdatedAt: null, costUpdatedByUserId: null };
}

function api({
  detail = product,
  variants = [variant('s'), variant('m', { isStale: true })],
  costs = [cost('s', '50'), cost('m', '50')],
  refresh = vi.fn<ApiClient['listings']['refreshOfferPublicationStatus']>(),
  usedInMany = vi.fn<ApiClient['bundles']['usedInMany']>().mockResolvedValue([]),
}: {
  detail?: Product;
  variants?: ProductVariant[];
  costs?: VariantCost[];
  refresh?: ApiClient['listings']['refreshOfferPublicationStatus'];
  usedInMany?: ApiClient['bundles']['usedInMany'];
} = {}): ApiClient {
  return createMockApiClient({
    products: {
      getById: vi.fn().mockResolvedValue({ ...detail, variants }),
      getVariantCosts: vi.fn().mockResolvedValue(costs),
    },
    inventory: {
      list: vi.fn().mockResolvedValue({
        items: [{ id: 'i1', productId: product.id, productVariantId: 's', availableQuantity: 4, reservedQuantity: 0 }],
        total: 1,
        limit: 20,
        offset: 0,
      }),
    },
    listings: {
      getProductOfferStatus: vi.fn().mockResolvedValue([
        {
          connectionId: 'conn-1',
          externalOfferId: '1700001',
          internalVariantId: 's',
          publicationStatus: 'active',
          lastStatusSyncedAt: null,
        },
      ]),
      refreshOfferPublicationStatus: refresh,
    },
    bundles: { usedInMany },
  });
}

describe('ProductPeekBody', () => {
  it('should show the four facts with the VAT rate and the margin from one cost', async () => {
    renderWithProviders(<ProductPeekBody product={product} />, { apiClient: api() });

    const facts = screen.getByText('Available').closest('dl') as HTMLElement;
    expect(within(facts).getByText('7')).toBeInTheDocument();
    expect(within(facts).getByText('3 held in orders')).toBeInTheDocument();
    expect(within(facts).getByText('23%')).toBeInTheDocument();
    // Net price 123 / 1.23 = 100, minus the cost of 50.
    expect(await within(facts).findByText('(50%)')).toBeInTheDocument();
    expect(within(facts).queryByText('Set')).toBeNull();
  });

  it('should say what it does not know instead of showing zero', async () => {
    renderWithProviders(
      <ProductPeekBody product={{ ...product, availableToPromise: null, taxRate: null }} />,
      { apiClient: api({ costs: [cost('s', '50'), cost('m', '60')] }) },
    );

    expect(screen.getByText('OpenLinker does not know the stock')).toBeInTheDocument();
    expect(await screen.findByText('The shop did not report a rate')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set the purchase price' })).toHaveAttribute(
      'href',
      '/products/ol_product_drill',
    );
  });

  it('should list the variants with the deleted-at-source flag and the offers once', async () => {
    const refresh = vi.fn<ApiClient['listings']['refreshOfferPublicationStatus']>();
    renderWithProviders(<ProductPeekBody product={product} />, { apiClient: api({ refresh }) });

    expect(await screen.findByText('Size: S')).toBeInTheDocument();
    expect(screen.getByText('Deleted at source')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader')).toBeNull();

    expect(await screen.findByText(/1700001/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(refresh).toHaveBeenCalledWith('conn-1', '1700001', 's');
  });

  it('should show the bundles the product is part of', async () => {
    const usedInMany = vi.fn<ApiClient['bundles']['usedInMany']>().mockResolvedValue([
      {
        bundleVariantId: 'bv-1',
        componentVariantId: 's',
        quantity: 2,
        bundle: { name: 'Drill kit', sku: 'KIT-1', price: 300, currency: 'PLN', imageUrl: null },
      },
    ]);
    renderWithProviders(<ProductPeekBody product={product} />, { apiClient: api({ usedInMany }) });

    expect(await screen.findByRole('link', { name: 'Drill kit' })).toHaveAttribute('href', '/products/bundles/bv-1');
    expect(screen.getByText('2 pcs per bundle')).toBeInTheDocument();
  });
});

describe('ProductPeek', () => {
  const view: ProductPeekView = { product, source: null, variants: null, price: '123,00 zł', onPublish: vi.fn() };

  it('should show the gross price and the actions without a make-bundle link', () => {
    renderWithProviders(
      <ProductPeek view={view} position={1} count={1} onNavigate={vi.fn()} onOpenChange={vi.fn()} />,
      { apiClient: api() },
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('gross price')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open product' })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Edit content' })).toBeInTheDocument();
    expect(within(dialog).queryByTestId('peek-make-bundle')).toBeNull();
  });
});
