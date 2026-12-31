import type { Connection } from '@openlinker/core/identifier-mapping';

import { PrestashopOrFilterIgnoredException } from '../../../../domain/exceptions/prestashop-or-filter-ignored.exception';
import type { IPrestashopWebserviceClient } from '../../../http/prestashop-webservice.client.interface';
import { PrestashopShopProductReader } from '../prestashop-shop-product.reader';

describe('PrestashopShopProductReader', () => {
  let resources: Record<string, unknown[]>;
  let listResources: jest.Mock;
  let reader: PrestashopShopProductReader;

  beforeEach(() => {
    resources = {
      products: [],
      combinations: [],
      product_options: [
        { id: 1, name: 'Colour' },
        { id: 2, name: 'Size' },
      ],
      product_option_values: [
        { id: 10, name: 'Red', id_attribute_group: 1 },
        { id: 20, name: 'M', id_attribute_group: 2 },
      ],
    };
    listResources = jest.fn((resource: string) => Promise.resolve(resources[resource] ?? []));
    reader = new PrestashopShopProductReader(
      { listResources } as unknown as IPrestashopWebserviceClient,
      { id: 'shop', config: { baseUrl: 'https://shop.test/', langId: 1 } } as unknown as Connection
    );
  });

  it('should return a product without combinations under its product id', async () => {
    resources.products = [
      { id: 7, name: [{ id: 1, value: 'Mug' }], reference: 'MUG', ean13: '5901234123457' },
    ];

    expect(await reader.readPage(null)).toEqual({
      items: [
        {
          externalProductId: '7',
          externalParentProductId: null,
          externalVariantId: null,
          name: 'Mug',
          variantName: null,
          sku: 'MUG',
          barcode: '5901234123457',
          url: 'https://shop.test/index.php?controller=product&id_product=7',
        },
      ],
      nextCursor: null,
    });
    // No combination in the shop, so nobody needs the option names.
    expect(listResources).not.toHaveBeenCalledWith('product_options', expect.anything());
  });

  it('should return a combination under both ids, because the two can be equal', async () => {
    resources.products = [{ id: 7, name: 'Shirt', reference: 'SHIRT', ean13: '' }];
    resources.combinations = [
      {
        id: 7,
        id_product: 7,
        reference: 'SHIRT-RED-M',
        ean13: '',
        associations: { product_option_values: [{ id: 10 }, { id: 20 }] },
      },
    ];

    const { items } = await reader.readPage(null);

    expect(items).toEqual([
      expect.objectContaining({
        externalProductId: '7:7',
        externalParentProductId: '7',
        externalVariantId: '7',
        name: 'Shirt',
        variantName: 'Red, M',
        sku: 'SHIRT-RED-M',
        barcode: null,
      }),
    ]);
  });

  it('should continue after the last product id', async () => {
    resources.products = Array.from({ length: 50 }, (_, i) => ({ id: i + 101, name: 'P' }));

    expect((await reader.readPage('100')).nextCursor).toBe('150');
    expect(listResources).toHaveBeenCalledWith(
      'products',
      expect.objectContaining({ idAfter: 100, sort: ['id_ASC'] }),
      50
    );
  });

  it('should refuse an answer about products it did not ask for', async () => {
    resources.products = [{ id: 7, name: 'Shirt' }];
    resources.combinations = [{ id: 1, id_product: 8 }];

    await expect(reader.readPage(null)).rejects.toBeInstanceOf(PrestashopOrFilterIgnoredException);
  });
});
