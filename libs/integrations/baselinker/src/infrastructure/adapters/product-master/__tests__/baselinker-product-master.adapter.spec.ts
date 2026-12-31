import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import {
  MasterBundleUnreadableError,
  MasterProductNotFoundError,
  isBulkProductReader,
  isBundleReader,
  isModifiedProductLister,
  isOpeningStockReader,
  isProductTaxRateReader,
} from '@openlinker/core/products';

import {
  CATEGORIES,
  CONNECTION_ID,
  MUG,
  SHIRT,
  SHIRT_BLACK,
  SHIRT_WHITE,
  TOKEN,
  baseConnection,
  fakeBase,
  productsData,
  type FakeBase,
} from '../../../../__tests__/baselinker-test-data';
import { createBaselinkerProductMaster } from '../../../../application/baselinker-adapter.factory';
import { BaselinkerApiError } from '../../../../domain/exceptions/baselinker-api.error';
import { BaselinkerNotSupportedException } from '../../../../domain/exceptions/baselinker-not-supported.exception';
import type { BaselinkerProductMasterAdapter } from '../baselinker-product-master.adapter';

const CATALOGUE = { '1': MUG, '10': SHIRT, '11': SHIRT_BLACK, '12': SHIRT_WHITE };

const ANSWERS = {
  getInventoryProductsData: productsData(CATALOGUE),
  getInventoryCategories: { categories: CATEGORIES },
  getInventoryManufacturers: { manufacturers: [{ manufacturer_id: 501, name: 'Domarex' }] },
  getInventoryPriceGroups: { price_groups: [{ price_group_id: 105, name: 'Domyślna', currency: 'PLN' }] },
};

/** Internal ids are `ol_<external id>`, so a mapping is visible in the assertion. */
const identifierMapping = {
  getExternalIds: jest.fn((_type: string, id: string) =>
    Promise.resolve([
      { connectionId: 'other', externalId: 'wrong' },
      { connectionId: CONNECTION_ID, externalId: id.replace('ol_', '') },
    ]),
  ),
  batchGetOrCreateInternalIds: jest.fn((requests: Array<{ externalId: string; connectionId: string }>) =>
    Promise.resolve(new Map(requests.map((r) => [`${r.externalId}:${r.connectionId}`, `ol_${r.externalId}`]))),
  ),
} as unknown as IdentifierMappingPort;

function adapterOver(
  base: FakeBase,
  config: Record<string, unknown> = {},
): Promise<BaselinkerProductMasterAdapter> {
  const connection = baseConnection();
  return createBaselinkerProductMaster({ ...connection, config: { ...connection.config, ...config } }, {
    identifierMapping,
    credentialsResolver: { get: jest.fn().mockResolvedValue({ token: TOKEN }) },
    fetchImpl: base.fetch,
  });
}

/** `count` list rows starting at id `from`, in Base's shape. */
function listRows(from: number, count: number): Record<string, { id: number }> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [String(from + i), { id: from + i }]));
}

describe('BaselinkerProductMasterAdapter', () => {
  describe('listExternalIds', () => {
    const pages = (params: Record<string, unknown>): unknown => ({
      products: params.page === 1 ? listRows(1, 1000) : params.page === 2 ? listRows(1001, 6) : [],
    });

    it('should cover a window that crosses a Base page', async () => {
      const base = fakeBase({ getInventoryProductsList: pages });

      const ids = await (await adapterOver(base)).listExternalIds({ offset: 998, limit: 4 });

      expect(ids).toEqual(['999', '1000', '1001', '1002']);
      expect(base.paramsOf('getInventoryProductsList')).toEqual([
        { inventory_id: 307, page: 1, filter_sort: 'id ASC' },
        { inventory_id: 307, page: 2, filter_sort: 'id ASC' },
      ]);
    });

    it('should start at the page the offset falls in and return a short last window', async () => {
      const base = fakeBase({ getInventoryProductsList: pages });

      expect(await (await adapterOver(base)).listExternalIds({ offset: 1000, limit: 500 })).toHaveLength(6);
      expect(base.paramsOf('getInventoryProductsList').map((p) => p.page)).toEqual([2]);
    });

    it('should fail on an unreadable page instead of reporting the end of the catalogue', async () => {
      const base = fakeBase({ getInventoryProductsList: {} });

      await expect((await adapterOver(base)).listExternalIds()).rejects.toThrow('no product list');
    });
  });

  describe('reads', () => {
    it('should read a product with its currency, manufacturer and category path', async () => {
      const product = await (await adapterOver(fakeBase(ANSWERS))).getProduct('ol_1');

      expect(product).toMatchObject({
        id: 'ol_1',
        price: 29.9,
        currency: 'PLN',
        categoryBreadcrumb: [
          { id: '201', name: 'Dom i kuchnia' },
          { id: '202', name: 'Kubki' },
        ],
      });
      expect(product.features).toContainEqual({ name: 'Producent', value: 'Domarex' });
    });

    it('should turn a product with variants into one product with those variants', async () => {
      const base = fakeBase(ANSWERS);

      const variants = await (await adapterOver(base)).getProductVariants('ol_10');

      expect(variants.map(({ id, productId, sku }) => ({ id, productId, sku }))).toEqual([
        { id: 'ol_11', productId: 'ol_10', sku: 'BLK-M' },
        { id: 'ol_12', productId: 'ol_10', sku: 'WHT-M' },
      ]);
      expect(base.paramsOf('getInventoryProductsData').map((p) => p.products)).toEqual([[10], [11, 12]]);
    });

    it('should read the variant names as the connection is configured', async () => {
      const adapter = await adapterOver(fakeBase(ANSWERS), { variantAxes: ['Kolor', 'Rozmiar'] });

      expect((await adapter.getProductVariants('ol_10')).map((variant) => variant.attributes)).toEqual([
        { Kolor: 'Czarny', Rozmiar: 'M' },
        { Kolor: 'Biały', Rozmiar: 'M' },
      ]);
    });

    it('should give a product without variants one synthetic variant', async () => {
      const variants = await (await adapterOver(fakeBase(ANSWERS))).getProductVariants('ol_1');

      expect(variants).toHaveLength(1);
      expect(variants[0]).toMatchObject({ id: 'ol_product:1', sku: 'UI-SIMPLE-001' });
    });

    it('should fail when Base lists a variant and does not return it', async () => {
      const base = fakeBase({ ...ANSWERS, getInventoryProductsData: productsData({ '10': SHIRT, '11': SHIRT_BLACK }) });

      await expect((await adapterOver(base)).getProductVariants('ol_10')).rejects.toThrow('variant(s) 12');
    });

    it('should return the category path root first', async () => {
      const path = await (await adapterOver(fakeBase(ANSWERS))).getProductCategories('ol_10');

      expect(path.map((category) => category.name)).toEqual(['Odzież', 'Koszulki']);
    });

    it('should state the tax rate of the product', async () => {
      const adapter = await adapterOver(fakeBase(ANSWERS));

      expect(await adapter.readProductTaxRate({ productId: 'ol_1' })).toMatchObject({ code: '23' });
    });

    it('should filter by name and leave a variant row out of a product list', async () => {
      const base = fakeBase({ ...ANSWERS, getInventoryProductsList: { products: { '1': {}, '11': {} } } });

      const products = await (await adapterOver(base)).searchProducts(' kubek ');

      expect(products.map((product) => product.id)).toEqual(['ol_1']);
      expect(base.paramsOf('getInventoryProductsList')[0]).toMatchObject({ filter_name: 'kubek' });
    });
  });

  describe('deletion', () => {
    it.each([
      ['Base no longer returns', 'ol_404'],
      ['has become a variant of another product', 'ol_11'],
    ])('should report a product that %s as deleted', async (_case, id) => {
      await expect((await adapterOver(fakeBase(ANSWERS))).getProduct(id)).rejects.toBeInstanceOf(
        MasterProductNotFoundError,
      );
    });

    it('should never read an unknown catalogue or a rejected token as a deletion', async () => {
      const base = fakeBase({ getInventoryProductsData: { status: 'ERROR', error_code: 'ERROR_STORAGE_ID' } });

      await expect((await adapterOver(base)).getProduct('ol_1')).rejects.toBeInstanceOf(BaselinkerApiError);
    });

    it('should never read an answer without a product map as a deletion', async () => {
      const base = fakeBase({ getInventoryProductsData: {} });

      await expect((await adapterOver(base)).getProduct('ol_1')).rejects.toThrow('no product map');
    });
  });

  describe('prefetchProducts', () => {
    it('should serve a page of products from memory afterwards', async () => {
      const base = fakeBase(ANSWERS);
      const adapter = await adapterOver(base);

      await adapter.prefetchProducts(['1', '10', '404']);
      const warmed = base.methods().length;
      for (const id of ['ol_1', 'ol_10']) {
        await adapter.getProduct(id);
        await adapter.getProductVariants(id);
        await adapter.readProductTaxRate({ productId: id });
      }

      expect(warmed).toBe(5);
      expect(base.methods()).toHaveLength(warmed);
      // An id Base did not return is asked for again, so its own read decides.
      await expect(adapter.getProduct('ol_404')).rejects.toBeInstanceOf(MasterProductNotFoundError);
      expect(base.methods()).toHaveLength(warmed + 1);
    });

    it('should split ids into calls of 100', async () => {
      const base = fakeBase(ANSWERS);

      await (await adapterOver(base)).prefetchProducts(Array.from({ length: 250 }, (_, i) => String(i + 1000)));

      const sizes = base.paramsOf('getInventoryProductsData').map((p) => (p.products as number[]).length);
      expect(sizes).toEqual([100, 100, 50]);
    });

    it('should leave a failure to the per-product reads', async () => {
      const base = fakeBase({ getInventoryProductsData: { status: 'ERROR', error_code: 'X' } });

      await expect((await adapterOver(base)).prefetchProducts(['1'])).resolves.toBeUndefined();
    });
  });

  it('should refuse every write and every filter Base cannot express', async () => {
    const adapter = await adapterOver(fakeBase({}));

    for (const call of [
      adapter.createProduct({ name: 'x', sku: 'x', price: 1 }),
      adapter.updateProduct('ol_1', {}),
      adapter.deleteProduct('ol_1'),
      adapter.upsertProductVariant('ol_1', { sku: 'x' }),
      adapter.assignCategories('ol_1', []),
      adapter.getProducts({ categoryIds: ['1'] }),
      adapter.getProducts({ status: 'active' }),
    ]) {
      await expect(call).rejects.toBeInstanceOf(BaselinkerNotSupportedException);
    }
  });

  it('should declare the bulk and tax rungs and not the modified-since one', async () => {
    const adapter = await adapterOver(fakeBase({}));

    expect(isBulkProductReader(adapter)).toBe(true);
    expect(isProductTaxRateReader(adapter)).toBe(true);
    expect(isModifiedProductLister(adapter)).toBe(false);
  });

  describe('readBundleComposition', () => {
    const BUNDLE = { ...MUG, sku: 'SET-1', is_bundle: true, bundle_products: { '1': 2, '11': 1 } };

    it('should be declared by a guard, not by the manifest', async () => {
      expect(isBundleReader(await adapterOver(fakeBase(ANSWERS)))).toBe(true);
    });

    it('should read the components in one call and key them as the product sync does', async () => {
      const base = fakeBase({ getInventoryProductsData: productsData({ ...CATALOGUE, '50': BUNDLE }) });

      const composition = await (await adapterOver(base)).readBundleComposition('50');

      expect(composition).toEqual({
        components: [
          { externalProductId: '1', externalVariantId: 'product:1', quantity: 2 },
          { externalProductId: '10', externalVariantId: '11', quantity: 1 },
        ],
      });
      expect(base.paramsOf('getInventoryProductsData').map((p) => p.products)).toEqual([[50], [1, 11]]);
    });

    it('should answer null for an ordinary product', async () => {
      const adapter = await adapterOver(fakeBase({ getInventoryProductsData: productsData(CATALOGUE) }));
      await expect(adapter.readBundleComposition('1')).resolves.toBeNull();
    });

    it('should refuse a bundle whose component Base no longer has, naming it', async () => {
      const gone = { ...BUNDLE, bundle_products: { '1': 1, '99': 1 } };
      const adapter = await adapterOver(
        fakeBase({ getInventoryProductsData: productsData({ ...CATALOGUE, '50': gone }) }),
      );

      const error = await adapter.readBundleComposition('50').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MasterBundleUnreadableError);
      expect(error).toMatchObject({
        externalProductId: '50',
        connectionId: CONNECTION_ID,
        componentIds: ['99'],
      });
    });

    it('should report a deleted bundle as gone from the master', async () => {
      const adapter = await adapterOver(fakeBase({ getInventoryProductsData: productsData(CATALOGUE) }));
      await expect(adapter.readBundleComposition('50')).rejects.toBeInstanceOf(MasterProductNotFoundError);
    });
  });

  describe('readOpeningStock', () => {
    const over = (catalogue: Record<string, unknown>): Promise<BaselinkerProductMasterAdapter> =>
      adapterOver(fakeBase({ ...ANSWERS, getInventoryProductsData: productsData(catalogue as never) }));
    const read = async (catalogue: Record<string, unknown>, variantId: string, productId = 'ol_10'): Promise<number | null> =>
      (await over({ ...CATALOGUE, ...catalogue })).readOpeningStock({ productId, variantId });

    it('should be declared by a guard, not by the manifest', async () => {
      expect(isOpeningStockReader(await adapterOver(fakeBase(ANSWERS)))).toBe(true);
    });

    it('should add up the warehouses of a variant and take off what is reserved', async () => {
      const stock = { bl_1: 7, bl_2: '5' };
      expect(await read({ '11': { ...SHIRT_BLACK, stock, reservations: { bl_1: 2 } } }, 'ol_11')).toBe(10);
    });

    it('should read the row of the product itself when it has no variants', async () => {
      expect(await read({ '1': { ...MUG, stock: { bl_1: 3 } } }, 'ol_product:1', 'ol_1')).toBe(3);
    });

    it('should never be negative', async () => {
      expect(await read({ '11': { ...SHIRT_BLACK, stock: { bl_1: 1 }, reservations: { bl_1: 4 } } }, 'ol_11')).toBe(0);
    });

    it('should tell no stock stated from a stock of 0', async () => {
      expect(await read({ '11': { ...SHIRT_BLACK, stock: [] } }, 'ol_11')).toBeNull();
      expect(await read({ '11': { ...SHIRT_BLACK, stock: { bl_1: 0 } } }, 'ol_11')).toBe(0);
    });

    it('should answer null for a variant Base does not list on the product', async () => {
      expect(await read({}, 'ol_999')).toBeNull();
    });
  });
});
