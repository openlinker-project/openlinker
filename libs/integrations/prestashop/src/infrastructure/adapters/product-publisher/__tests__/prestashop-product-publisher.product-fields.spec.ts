/**
 * PrestaShop Product Publisher - product fields (#4727)
 *
 * Which fields a publish writes: the catalogue SKU, barcode and weight, the
 * retry key in `supplier_reference`, the fields that put a product on sale, and
 * the fields of the shop an update keeps, since the webservice PUT stores every
 * field left out as empty or 0.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher/__tests__
 */
import {
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
  type PublishProductCommand,
} from '@openlinker/core/listings';
import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  PrestashopApiException,
  PrestashopResourceNotFoundException,
} from '@openlinker/integrations-prestashop';

import { PrestashopPermissionDeniedException } from '../../../../domain/exceptions/prestashop-permission-denied.exception';
import type { IPrestashopWebserviceClient } from '../../../http/prestashop-webservice.client.interface';
import type { PrestashopSalesCountryResolver } from '../../../provisioners/prestashop-sales-country.resolver';
import type { PrestashopTaxRateResolver } from '../../../provisioners/prestashop-tax-rate.resolver';
import { PrestashopProductPublisherAdapter } from '../prestashop-product-publisher.adapter';

const VARIANT_ID = 'ol_variant_00000000000000000000000000004727';
const SALE_FIELDS = {
  state: '1',
  available_for_order: '1',
  show_price: '1',
  minimal_quantity: '1',
};

const connection = {
  id: 'conn-ps-1',
  platformType: 'prestashop',
  name: 'Test PS',
  status: 'active',
  config: { baseUrl: 'https://shop.example', langId: 1 },
  credentialsRef: 'cred-1',
  adapterKey: 'prestashop.webservice.v1',
  enabledCapabilities: ['ProductPublisher'],
  createdAt: new Date(),
  updatedAt: new Date(),
} as unknown as Connection;

function command(overrides: Partial<PublishProductCommand> = {}): PublishProductCommand {
  return {
    internalVariantId: VARIANT_ID,
    sku: 'TS-BLK-M',
    barcode: '5901234123457',
    weight: 0.25,
    connectionId: 'conn-ps-1',
    destinationCategoryIds: ['12'],
    price: { amount: 123, currency: 'PLN' },
    taxRate: '23',
    stock: 5,
    status: 'published',
    content: { title: 'T-shirt', description: 'Cotton' },
    ...overrides,
  };
}

/** A finished product as the JSON read reports it, with values the seller set. */
function shopProduct(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 100,
    state: '1',
    active: '1',
    available_for_order: '1',
    show_price: '0',
    minimal_quantity: '2',
    reference: 'TS-BLK-M',
    supplier_reference: 'SUPPLIER-7',
    ean13: '4006381333931',
    weight: '1.500000',
    width: '30.000000',
    id_manufacturer: '4',
    manufacturer_name: 'Acme',
    quantity: '5',
    id_category_default: '7',
    name: [
      { id: '1', value: 'Old name' },
      { id: '2', value: 'Alter Name' },
    ],
    description_short: 'Short text of the seller',
    associations: { categories: [{ id: '7' }] },
    ...overrides,
  };
}

type Row = Record<string, unknown>;
interface ShopRows {
  products?: Row[];
  combinations?: Row[] | Error;
  version?: string | Error;
}

describe('PrestashopProductPublisherAdapter - product fields (#4727)', () => {
  let client: jest.Mocked<IPrestashopWebserviceClient>;
  let adapter: PrestashopProductPublisherAdapter;

  /** Answers list reads from `rows`, honouring the one plain-column filter each read sends. */
  function shopHas({ products = [], combinations = [], version = '9.0.2' }: ShopRows): void {
    const filtered = (rows: Row[], custom: Record<string, unknown> = {}): Row[] =>
      rows.filter((row) =>
        Object.entries(custom).every(
          ([key, value]) =>
            String(row[key] as string).toLowerCase() === String(value as string).toLowerCase()
        )
      );
    client.listResources.mockImplementation((resource, filters) => {
      switch (resource) {
        case 'products':
          return Promise.resolve(filtered(products, filters?.custom) as never);
        case 'combinations':
          return combinations instanceof Error
            ? Promise.reject(combinations)
            : Promise.resolve(filtered(combinations, filters?.custom) as never);
        case 'configurations':
          return version instanceof Error
            ? Promise.reject(version)
            : Promise.resolve([{ name: 'PS_VERSION_DB', value: version }] as never);
        case 'stock_availables':
          return Promise.resolve([{ id: '1', ...filters?.custom, quantity: '0' }] as never);
        default:
          return Promise.resolve([]);
      }
    });
    client.getResource.mockImplementation((_resource, id) => {
      const row = products.find((product) => String(product.id as string) === String(id));
      return row
        ? Promise.resolve(row as never)
        : Promise.reject(new PrestashopResourceNotFoundException(`no product ${id}`));
    });
  }

  const createdBody = (): Row => {
    const call = client.createResource.mock.calls.find(([resource]) => resource === 'products');
    if (!call) throw new Error('no product was created');
    return call[1];
  };
  const updatedBody = (): Row => {
    const call = client.updateResource.mock.calls.find(([resource]) => resource === 'products');
    if (!call) throw new Error('no product was updated');
    return call[2];
  };
  const wroteNoProduct = (): void => {
    expect(client.createResource).not.toHaveBeenCalled();
    expect(client.updateResource).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    client = {
      getResource: jest.fn(),
      listResources: jest.fn(),
      createResource: jest.fn().mockResolvedValue({ id: '100', active: '1' }),
      updateResource: jest
        .fn()
        .mockImplementation((_resource: string, id: string | number) =>
          Promise.resolve({ id: String(id), active: '1' })
        ),
      deleteResource: jest.fn(),
      uploadImage: jest.fn(),
    };
    shopHas({});
    adapter = new PrestashopProductPublisherAdapter(
      client,
      connection,
      undefined,
      {
        findTaxRulesGroupForRate: jest.fn().mockResolvedValue(1),
        resolveTaxRulesGroupRate: jest.fn(),
      } as unknown as PrestashopTaxRateResolver,
      {
        resolve: jest
          .fn()
          .mockResolvedValue({ countryId: 14, iso2: 'PL', source: 'setting', taxesEnabled: true }),
      } as unknown as PrestashopSalesCountryResolver
    );
  });

  describe('a new product', () => {
    it('should carry the SKU, barcode and weight of the catalogue, and the variant id as the retry key', async () => {
      const result = await adapter.publishProduct(command());

      expect(createdBody()).toMatchObject({
        reference: 'TS-BLK-M',
        ean13: '5901234123457',
        weight: '0.250000',
        supplier_reference: VARIANT_ID,
      });
      expect(result).toEqual({ externalProductId: '100', status: 'published' });
    });

    it('should show no OpenLinker id as the reference when the variant has no SKU', async () => {
      await adapter.publishProduct(command({ sku: undefined }));

      expect(createdBody()).not.toHaveProperty('reference');
      expect(createdBody().supplier_reference).toBe(VARIANT_ID);
    });

    it('should be on sale, unless platformParams says otherwise', async () => {
      await adapter.publishProduct(command());
      expect(createdBody()).toMatchObject(SALE_FIELDS);

      client.createResource.mockClear();
      await adapter.publishProduct(command({ platformParams: { minimal_quantity: '6' } }));
      expect(createdBody()).toMatchObject({ ...SALE_FIELDS, minimal_quantity: '6' });
    });

    it('should belong to the default category when the publish names none', async () => {
      await adapter.publishProduct(command({ destinationCategoryIds: [] }));

      expect(createdBody()).toMatchObject({
        id_category_default: '2',
        associations: { categories: { category: [{ id: '2' }] } },
      });
    });
  });

  describe('a retry after a stopped publish', () => {
    it('should update the product found by the retry key instead of creating a second one', async () => {
      shopHas({ products: [shopProduct({ id: 900, supplier_reference: VARIANT_ID })] });

      const result = await adapter.publishProduct(command());

      expect(client.createResource).not.toHaveBeenCalled();
      expect(updatedBody()).toMatchObject({ id: '900', supplier_reference: VARIANT_ID });
      expect(result.externalProductId).toBe('900');
    });

    it('should find a product that carries the id in its reference, and move the id to the retry key', async () => {
      shopHas({
        products: [shopProduct({ id: 900, reference: VARIANT_ID, supplier_reference: '' })],
      });

      await adapter.publishProduct(command());

      expect(client.createResource).not.toHaveBeenCalled();
      expect(updatedBody()).toMatchObject({
        id: '900',
        reference: 'TS-BLK-M',
        supplier_reference: VARIANT_ID,
      });
    });

    it('should create nothing when the lookup fails', async () => {
      client.listResources.mockRejectedValue(new PrestashopApiException('WS down', 503));

      await expect(adapter.publishProduct(command())).rejects.toBeInstanceOf(PrestashopApiException);
      wroteNoProduct();
    });
  });

  describe('an update of a linked product', () => {
    it('should keep every field of the shop that the publish does not send', async () => {
      shopHas({ products: [shopProduct()] });

      await adapter.publishProduct(
        command({
          externalProductId: '100',
          sku: undefined,
          barcode: undefined,
          weight: undefined,
          destinationCategoryIds: [],
        })
      );

      expect(updatedBody()).toMatchObject({
        id: '100',
        reference: 'TS-BLK-M',
        supplier_reference: 'SUPPLIER-7',
        ean13: '4006381333931',
        weight: '1.500000',
        width: '30.000000',
        id_manufacturer: '4',
        id_category_default: '7',
        description_short: 'Short text of the seller',
        show_price: '0',
        minimal_quantity: '2',
      });
      // Left out, the webservice keeps the categories, features and photos.
      expect(updatedBody()).not.toHaveProperty('associations');
      // Reported by the webservice, but refused on a PUT.
      expect(updatedBody()).not.toHaveProperty('manufacturer_name');
      expect(updatedBody()).not.toHaveProperty('quantity');
    });

    it('should write the values the catalogue has over those of the shop', async () => {
      shopHas({ products: [shopProduct({ reference: 'OLD-SKU' })] });

      await adapter.publishProduct(command({ externalProductId: '100' }));

      expect(updatedBody()).toMatchObject({
        reference: 'TS-BLK-M',
        ean13: '5901234123457',
        weight: '0.250000',
        price: '100.000000',
        id_category_default: '12',
        name: { language: [{ '@_id': '1', '#text': 'T-shirt' }] },
      });
    });

    it('should give a product published earlier its SKU and put it on sale', async () => {
      shopHas({
        products: [
          shopProduct({
            reference: VARIANT_ID,
            state: '0',
            available_for_order: '0',
            show_price: '0',
            minimal_quantity: '0',
          }),
        ],
      });

      await adapter.publishProduct(command({ externalProductId: '100' }));

      expect(updatedBody()).toMatchObject({ reference: 'TS-BLK-M', ...SALE_FIELDS });
    });

    it('should clear an OpenLinker id from the reference when the variant has no SKU', async () => {
      shopHas({ products: [shopProduct({ reference: VARIANT_ID })] });

      await adapter.publishProduct(command({ externalProductId: '100', sku: undefined }));

      expect(updatedBody().reference).toBe('');
    });

    it('should add the default category to a product that belongs to none', async () => {
      shopHas({ products: [shopProduct({ associations: {} })] });

      await adapter.publishProduct(
        command({ externalProductId: '100', destinationCategoryIds: [] })
      );

      expect(updatedBody()).toMatchObject({
        id_category_default: '7',
        associations: { categories: { category: [{ id: '7' }] } },
      });
    });

    it('should report a product deleted in the shop as a missing target', async () => {
      await expect(
        adapter.publishProduct(command({ externalProductId: '100' }))
      ).rejects.toMatchObject({
        name: ProductPublishTargetNotFoundException.name,
        externalProductId: '100',
      });
      wroteNoProduct();
    });
  });

  describe('a SKU another product has', () => {
    const rejection = async (cmd: PublishProductCommand): Promise<ProductPublishRejectedException> =>
      adapter.publishProduct(cmd).then(
        () => {
          throw new Error('the publish was not refused');
        },
        (error: ProductPublishRejectedException) => error
      );

    it('should refuse a new product and name the product that has the SKU', async () => {
      shopHas({
        products: [
          shopProduct({
            id: 55,
            name: [
              { id: '1', value: 'Black shirt' },
              { id: '2', value: 'Schwarzes Hemd' },
            ],
          }),
        ],
      });

      const error = await rejection(command());

      expect(error).toBeInstanceOf(ProductPublishRejectedException);
      expect(error.errors[0]).toMatchObject({ code: 'SKU_ALREADY_USED' });
      expect(error.errors[0]?.message).toContain('"TS-BLK-M"');
      expect(error.errors[0]?.message).toContain('product 55 "Black shirt"');
      wroteNoProduct();
    });

    it('should refuse a SKU that a combination has, and name its product', async () => {
      shopHas({
        products: [shopProduct({ id: 56, reference: 'TS', name: 'Shirts' })],
        combinations: [{ id: 9, id_product: 56, reference: 'TS-BLK-M' }],
      });

      const error = await rejection(command());

      expect(error.errors[0]).toMatchObject({ code: 'SKU_ALREADY_USED' });
      expect(error.errors[0]?.message).toContain('a variant of product 56 "Shirts"');
      wroteNoProduct();
    });

    it('should not read a SKU that differs only in case as taken', async () => {
      shopHas({ products: [shopProduct({ id: 55, reference: 'ts-blk-m' })] });

      await adapter.publishProduct(command());

      expect(createdBody().reference).toBe('TS-BLK-M');
    });

    it('should publish a linked product with a warning and leave its reference alone', async () => {
      shopHas({
        products: [
          shopProduct({ reference: 'OLD-SKU' }),
          shopProduct({ id: 55, name: 'Black shirt' }),
        ],
      });

      const result = await adapter.publishProduct(command({ externalProductId: '100' }));

      expect(updatedBody().reference).toBe('OLD-SKU');
      expect(result.warnings).toEqual([expect.stringContaining('product 55 "Black shirt"')]);
    });

    it('should still publish, with a warning, when the key may not read combinations', async () => {
      shopHas({
        combinations: new PrestashopPermissionDeniedException(
          'no access',
          'combinations',
          'GET',
          401
        ),
      });

      const result = await adapter.publishProduct(command());

      expect(createdBody().reference).toBe('TS-BLK-M');
      expect(result.warnings).toEqual([expect.stringContaining('combinations')]);
    });

    it.each(['A|B', 'A[1]', '12,5'])(
      'should publish "%s" with a warning, since the webservice cannot search for it',
      async (sku) => {
        const result = await adapter.publishProduct(command({ sku }));

        expect(createdBody().reference).toBe(sku);
        expect(result.warnings).toEqual([expect.stringContaining(sku)]);
        expect(client.listResources).not.toHaveBeenCalledWith(
          'products',
          expect.objectContaining({ custom: { reference: sku } }),
          expect.anything(),
          expect.anything()
        );
      }
    );
  });

  describe('a SKU PrestaShop cannot store', () => {
    it.each([
      ['SKU_TOO_LONG', 'X'.repeat(65)],
      ['SKU_INVALID_CHARACTERS', 'AB=C'],
      ['SKU_INVALID_CHARACTERS', '{AB}'],
    ])('should refuse with %s before it reads or writes the shop', async (code, sku) => {
      await expect(adapter.publishProduct(command({ sku }))).rejects.toMatchObject({
        statusCode: 0,
        errors: [expect.objectContaining({ code })],
      });
      expect(client.listResources).not.toHaveBeenCalled();
      wroteNoProduct();
    });

    it('should count characters, not UTF-16 units, against the limit', async () => {
      const sku = '\u{1F455}'.repeat(64);

      await adapter.publishProduct(command({ sku }));

      expect(createdBody().reference).toBe(sku);
    });
  });

  describe('a barcode', () => {
    it('should be written with 14 digits on PrestaShop 9', async () => {
      const result = await adapter.publishProduct(command({ barcode: '15901234123454' }));

      expect(createdBody().ean13).toBe('15901234123454');
      expect(result.warnings).toBeUndefined();
    });

    it.each(['8.2.1', '1.7.6.9', new PrestashopApiException('WS down', 503)])(
      'should be left out with a warning when 14 digits do not fit (shop version: %s)',
      async (version) => {
        shopHas({ version });

        const result = await adapter.publishProduct(command({ barcode: '15901234123454' }));

        expect(createdBody()).not.toHaveProperty('ean13');
        expect(result.warnings).toEqual([expect.stringContaining('15901234123454')]);
      }
    );

    it('should drop the leading zero of a 14-digit barcode that is an EAN-13', async () => {
      shopHas({ version: '8.2.1' });

      const result = await adapter.publishProduct(command({ barcode: '05901234123457' }));

      expect(createdBody().ean13).toBe('5901234123457');
      expect(result.warnings).toBeUndefined();
    });

    it('should be left out with a warning when it is not a barcode', async () => {
      const result = await adapter.publishProduct(command({ barcode: 'N/A' }));

      expect(createdBody()).not.toHaveProperty('ean13');
      expect(result.warnings).toEqual([expect.stringContaining('"N/A"')]);
    });
  });
});
