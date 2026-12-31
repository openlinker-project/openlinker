import type { ShopifyGraphqlClient } from '../../../http/shopify-graphql-client';
import { ShopifyShopProductReader } from '../shopify-shop-product.reader';

const END = { hasNextPage: false, endCursor: null };

function variant(id: number, sku: string | null = null): Record<string, unknown> {
  return { id: `gid://shopify/ProductVariant/${id}`, title: 'Red / M', sku, barcode: '' };
}

function product(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'gid://shopify/Product/1',
    title: 'Shirt',
    isGiftCard: false,
    hasOnlyDefaultVariant: false,
    variants: { nodes: [variant(11, 'A')], pageInfo: END },
    ...overrides,
  };
}

describe('ShopifyShopProductReader', () => {
  let query: jest.Mock;
  let reader: ShopifyShopProductReader;

  beforeEach(() => {
    query = jest.fn();
    reader = new ShopifyShopProductReader(
      { query } as unknown as ShopifyGraphqlClient,
      'my-shop.myshopify.com'
    );
  });

  it('should return a product without options under its product id, with its variant id', async () => {
    query.mockResolvedValue({
      products: { nodes: [product({ hasOnlyDefaultVariant: true })], pageInfo: END },
    });

    expect(await reader.readPage(null)).toEqual({
      items: [
        {
          externalProductId: '1',
          externalParentProductId: null,
          externalVariantId: '11',
          name: 'Shirt',
          variantName: null,
          sku: 'A',
          barcode: null,
          url: 'https://admin.shopify.com/store/my-shop/products/1',
        },
      ],
      nextCursor: null,
    });
  });

  it('should return every variant of a product with options, past its first page too', async () => {
    query
      .mockResolvedValueOnce({
        products: {
          nodes: [
            product({
              variants: { nodes: [variant(11)], pageInfo: { hasNextPage: true, endCursor: 'v1' } },
            }),
          ],
          pageInfo: { hasNextPage: true, endCursor: 'p1' },
        },
      })
      .mockResolvedValueOnce({ product: { variants: { nodes: [variant(12)], pageInfo: END } } });

    const page = await reader.readPage('p0');

    expect(page.nextCursor).toBe('p1');
    expect(page.items).toEqual(
      ['11', '12'].map((externalProductId): unknown =>
        expect.objectContaining({
          externalProductId,
          externalParentProductId: '1',
          externalVariantId: null,
          variantName: 'Red / M',
        })
      )
    );
    expect(query).toHaveBeenNthCalledWith(1, expect.anything(), { first: 10, after: 'p0' });
  });

  it('should leave out gift cards', async () => {
    query.mockResolvedValue({
      products: { nodes: [product({ isGiftCard: true })], pageInfo: END },
    });

    expect((await reader.readPage(null)).items).toEqual([]);
  });
});
