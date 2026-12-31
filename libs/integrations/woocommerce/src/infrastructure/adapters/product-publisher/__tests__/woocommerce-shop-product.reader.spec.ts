import type { IWooCommerceHttpClient } from '../../../http/woocommerce-http-client.interface';
import { WooCommerceShopProductReader } from '../woocommerce-shop-product.reader';

interface Row {
  id: number;
  type: string;
  name: string;
  sku: string;
  global_unique_id?: string;
  permalink?: string;
}

function simple(id: number): Row {
  return { id, type: 'simple', name: `Product ${id}`, sku: `S${id}` };
}

describe('WooCommerceShopProductReader', () => {
  let products: Row[];
  let variations: Record<number, unknown[]>;
  let get: jest.Mock;
  let reader: WooCommerceShopProductReader;

  /** Every id the reader returns, page after page. `between` runs before each later page. */
  async function readAll(between: () => void = () => undefined): Promise<string[]> {
    const ids: string[] = [];
    for (let cursor: string | null = null, first = true; first || cursor !== null; first = false) {
      if (!first) {
        between();
      }
      const page = await reader.readPage(cursor);
      ids.push(...page.items.map((item) => item.externalProductId));
      cursor = page.nextCursor;
    }
    return ids;
  }

  beforeEach(() => {
    products = [];
    variations = {};
    get = jest.fn((path: string, params: { offset: number; per_page: number }) => {
      const parent = /products\/(\d+)\/variations/.exec(path)?.[1];
      return Promise.resolve(
        parent === undefined
          ? products.slice(params.offset, params.offset + params.per_page)
          : variations[Number(parent)] ?? []
      );
    });
    reader = new WooCommerceShopProductReader({ get } as unknown as IWooCommerceHttpClient);
  });

  it('should return a simple product under its product id', async () => {
    products = [
      {
        ...simple(10),
        name: 'Tom &amp; Jerry',
        global_unique_id: '5901234123457',
        permalink: 'https://shop.test/tom',
      },
    ];

    expect(await reader.readPage(null)).toEqual({
      items: [
        {
          externalProductId: '10',
          externalParentProductId: null,
          externalVariantId: null,
          name: 'Tom & Jerry',
          variantName: null,
          sku: 'S10',
          barcode: '5901234123457',
          url: 'https://shop.test/tom',
        },
      ],
      nextCursor: null,
    });
  });

  it('should return the variations of a variable product with their parent', async () => {
    products = [{ ...simple(10), type: 'variable', sku: 'PARENT' }];
    variations[10] = [
      { id: 11, sku: 'RED-M', attributes: [{ option: 'Red' }, { option: 'M' }] },
      // WooCommerce fills an empty SKU with the one of the parent.
      { id: 12, sku: 'PARENT', attributes: [{ option: '' }] },
    ];

    const { items } = await reader.readPage(null);

    expect(items).toEqual([
      expect.objectContaining({
        externalProductId: '11',
        externalParentProductId: '10',
        variantName: 'Red, M',
        sku: 'RED-M',
      }),
      expect.objectContaining({ externalProductId: '12', variantName: null, sku: null }),
    ]);
  });

  it('should leave out types that are not sold on their own', async () => {
    products = [{ ...simple(1), type: 'grouped' }, { ...simple(2), type: 'external' }, simple(3)];

    expect(await readAll()).toEqual(['3']);
  });

  it('should read every product once', async () => {
    products = Array.from({ length: 60 }, (_, i) => simple(i + 1));

    expect(await readAll()).toEqual(products.map(({ id }) => String(id)));
  });

  it('should skip no product when others are deleted between two pages', async () => {
    products = Array.from({ length: 90 }, (_, i) => simple(i + 1));
    let removed = false;

    const ids = await readAll(() => {
      if (!removed) {
        products = products.slice(20);
        removed = true;
      }
    });

    expect(new Set(ids).size).toBe(90);
  });

  it('should refuse a cursor it did not write', async () => {
    await expect(reader.readPage('abc')).rejects.toThrow('Unreadable');
  });
});
