import type { ShoperHttpClient } from '../../../http/shoper-http-client';
import type { ShoperShopContextProvider } from '../../../shop-context/shoper-shop-context.provider';
import { ShoperShopProductReader } from '../shoper-shop-product.reader';

function product(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    product_id: id,
    code: `C${id}`,
    ean: '',
    translations: { pl_PL: { name: `Produkt ${id}` } },
    stock: { stock_id: `9${id}` },
    ...overrides,
  };
}

function stock(id: string, productId: string, extended: string, options: unknown = []): unknown {
  return {
    stock_id: id,
    product_id: productId,
    code: `S${id}`,
    ean: '5901234123457',
    default: extended === '0' ? '1' : '0',
    extended,
    options,
  };
}

describe('ShoperShopProductReader', () => {
  let lists: Record<string, unknown[]>;
  let get: jest.Mock;
  let reader: ShoperShopProductReader;

  beforeEach(() => {
    lists = { '/products': [], '/product-stocks': [], '/option-values': [] };
    get = jest.fn((path: string) =>
      Promise.resolve({
        data:
          path === '/options/1'
            ? { option_id: '1', translations: { pl_PL: { name: 'Kolor' } } }
            : { count: String(lists[path].length), pages: 1, page: 1, list: lists[path] },
      })
    );
    reader = new ShoperShopProductReader(
      { get } as unknown as ShoperHttpClient,
      { get: () => Promise.resolve({ language: 'pl_PL' }) } as unknown as ShoperShopContextProvider
    );
  });

  it('should return a product without variants with the stock id its orders carry', async () => {
    lists['/products'] = [product('5')];
    lists['/product-stocks'] = [stock('95', '5', '0')];

    expect(await reader.readPage(null)).toEqual({
      items: [
        {
          externalProductId: '5',
          externalParentProductId: null,
          externalVariantId: '95',
          name: 'Produkt 5',
          variantName: null,
          sku: 'C5',
          barcode: null,
          url: null,
        },
      ],
      nextCursor: null,
    });
  });

  it('should return the variants and not the base stock they are made from', async () => {
    lists['/products'] = [product('5')];
    lists['/product-stocks'] = [stock('95', '5', '0'), stock('96', '5', '1', { '1': '4' })];
    lists['/option-values'] = [
      { ovalue_id: '4', option_id: '1', translations: { pl_PL: { value: 'Czerwony' } } },
    ];

    expect((await reader.readPage(null)).items).toEqual([
      expect.objectContaining({
        externalProductId: '5:96',
        externalParentProductId: '5',
        externalVariantId: '96',
        variantName: 'Czerwony',
        sku: 'S96',
        barcode: '5901234123457',
      }),
    ]);
  });

  it('should ask only for products after the last one', async () => {
    lists['/products'] = [product('8')];

    await reader.readPage('5');

    expect(get).toHaveBeenCalledWith(
      '/products',
      expect.objectContaining({
        order: 'product_id ASC',
        filters: JSON.stringify({ product_id: { '>': 5 } }),
      })
    );
  });

  it('should stop instead of reading the first page for ever when the shop drops the filter', async () => {
    lists['/products'] = [product('1')];

    await expect(reader.readPage('5')).rejects.toThrow('ignored the position filter');
  });
});
