import type { Connection, IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import {
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
  type PublishProductCommand,
} from '@openlinker/core/listings';
import { ContendedWriteError } from '@openlinker/core/sync';
import type { CachePort } from '@openlinker/shared';

import { ShoperApiError } from '../../../../domain/exceptions/shoper-api.error';
import { MAP_CONTEXT } from '../../../__tests__/shoper-test-data';
import type { ShoperShopContextProvider } from '../../../shop-context/shoper-shop-context.provider';
import { ShoperOptionWriteGuard } from '../shoper-option-write.guard';
import { ShoperProductPublisherAdapter } from '../shoper-product-publisher.adapter';
import { FakeShoperShop } from './fake-shoper-shop';

/** One variant of a T-shirt sold in colour and size. */
function variant(
  colour: string,
  size: string,
  overrides: Partial<PublishProductCommand> = {},
): PublishProductCommand {
  return {
    internalVariantId: `ol_variant_${colour}_${size}`,
    connectionId: 'conn-1',
    destinationCategoryIds: ['38'],
    price: { amount: 59.99, currency: 'PLN' },
    stock: 7,
    status: 'published',
    sku: `TS-${colour}-${size}`,
    barcode: '4006381333931',
    weight: 0.2,
    content: { title: 'T-shirt', description: '<p>bawełna</p>', imageUrls: ['https://img.example/a.jpg'] },
    variantGroup: {
      groupId: 'ol_product_tshirt',
      attributes: [
        { name: 'Kolor', value: colour },
        { name: 'Rozmiar', value: size },
      ],
      groupAttributeValues: { Kolor: ['czerwony', 'niebieski'], Rozmiar: ['M', 'L'] },
    },
    ...overrides,
  };
}

function withParent(cmd: PublishProductCommand, parentId: string): PublishProductCommand {
  return { ...cmd, variantGroup: { ...cmd.variantGroup!, externalParentProductId: parentId } };
}

interface Harness {
  shop: FakeShoperShop;
  adapter: ShoperProductPublisherAdapter;
  mapped: Map<string, string>;
}

function setup(options: { cache?: CachePort } = {}): Harness {
  const shop = new FakeShoperShop();
  const mapped = new Map<string, string>();
  const identifierMapping = {
    getInternalId: (_type: string, externalId: string) => Promise.resolve(mapped.get(externalId) ?? null),
  } as unknown as IdentifierMappingPort;
  const adapter = new ShoperProductPublisherAdapter(
    shop.client(),
    { get: () => Promise.resolve(MAP_CONTEXT) } as unknown as ShoperShopContextProvider,
    { id: 'conn-1', adapterKey: 'shoper.restapi.v1' } as unknown as Connection,
    {
      identifierMapping,
      optionWriteGuard: new ShoperOptionWriteGuard(options.cache, 'shoper:variant-options-write:shop'),
    },
  );
  return { shop, adapter, mapped };
}

/** A shop that already has the "Kolor / Rozmiar" group with the values the T-shirt needs. */
function seedOptions(shop: FakeShoperShop): { groupId: string; kolor: string; rozmiar: string; values: Record<string, string> } {
  const groupId = shop.addGroup('Odzież');
  const kolor = shop.addOption(groupId, 'Kolor');
  const rozmiar = shop.addOption(groupId, 'Rozmiar');
  const values = {
    czerwony: shop.addValue(kolor, 'czerwony'),
    niebieski: shop.addValue(kolor, 'niebieski'),
    M: shop.addValue(rozmiar, 'M'),
    L: shop.addValue(rozmiar, 'L'),
  };
  return { groupId, kolor, rozmiar, values };
}

async function refusal(promise: Promise<unknown>): Promise<ProductPublishRejectedException> {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProductPublishRejectedException);
  return error as ProductPublishRejectedException;
}

describe('ShoperProductPublisherAdapter - products with variants', () => {
  it('should declare that it publishes a variant group as one product with choices', () => {
    expect(setup().adapter.publishesVariantGroups()).toBe(true);
  });

  describe('first variant of a new product', () => {
    it('should create one hidden product bound to the option group, add the variant row, then show the product', async () => {
      const { shop, adapter } = setup();
      const seeded = seedOptions(shop);

      const result = await adapter.publishProduct(variant('czerwony', 'M'));

      const productId = result.externalParentProductId!;
      const row = shop.stocks.get(result.externalVariantId!)!;
      expect(result.externalProductId).toBe(`${productId}:${result.externalVariantId}`);
      expect(result.status).toBe('published');
      expect(row).toMatchObject({
        product_id: productId,
        extended: 1,
        price: 59.99,
        price_type: 1,
        stock: 7,
        code: 'TS-czerwony-M',
        ean: '4006381333931',
        weight: 0.2,
        weight_type: 1,
        active: 1,
        options: { [seeded.kolor]: seeded.values.czerwony, [seeded.rozmiar]: seeded.values.M },
      });

      const productCreate = shop.writes().find((c) => c.method === 'POST' && c.path === '/products')!;
      expect(productCreate.body).toMatchObject({
        group_id: Number(seeded.groupId),
        translations: { pl_PL: { name: 'T-shirt', active: 0 } },
        stock: { price: 59.99, stock: 0, weight: 0.2 },
        category_id: 38,
      });
      // The base row carries no code or EAN: those belong to the variant row.
      expect((productCreate.body as { stock: Record<string, unknown> }).stock).not.toHaveProperty('code');
      expect((productCreate.body as { stock: Record<string, unknown> }).stock).not.toHaveProperty('ean');
      expect(shop.products.get(productId)).toMatchObject({ translations: { pl_PL: { active: 1 } } });

      // The product becomes visible only after its first variant row exists and is switched on.
      const order = shop.writes().map((c) => `${c.method} ${c.path.replace(/\d+/g, 'N')}`);
      expect(order).toEqual([
        'POST /products',
        'POST /product-stocks',
        'PUT /product-stocks/N',
        'PUT /products/N',
        'POST /product-images',
      ]);
      expect(shop.groups.size).toBe(1);
      expect(shop.options.size).toBe(2);
      expect(shop.values.size).toBe(4);
    });

    it('should leave a product published as a draft hidden', async () => {
      const { shop, adapter } = setup();
      seedOptions(shop);

      const result = await adapter.publishProduct(variant('czerwony', 'M', { status: 'draft' }));

      expect(result.status).toBe('draft');
      expect(shop.products.get(result.externalParentProductId!)).toMatchObject({
        translations: { pl_PL: { active: 0 } },
      });
    });
  });

  describe('second variant and second publish', () => {
    it('should add the second variant as a row of the same product, creating no product, group or value', async () => {
      const { shop, adapter } = setup();
      seedOptions(shop);
      const first = await adapter.publishProduct(variant('czerwony', 'M'));
      const before = { products: shop.products.size, groups: shop.groups.size, values: shop.values.size };

      const second = await adapter.publishProduct(withParent(variant('niebieski', 'L'), first.externalParentProductId!));

      expect(second.externalParentProductId).toBe(first.externalParentProductId);
      expect(second.externalVariantId).not.toBe(first.externalVariantId);
      expect({ products: shop.products.size, groups: shop.groups.size, values: shop.values.size }).toEqual(before);
      // Every sibling sends the same gallery; only the first one uploads it, the rest stay quiet.
      expect(shop.writes().filter((c) => c.path === '/product-images')).toHaveLength(1);
      expect(second.warnings).toBeUndefined();
    });

    it('should update the existing row on a re-publish and create nothing', async () => {
      const { shop, adapter } = setup();
      seedOptions(shop);
      const first = await adapter.publishProduct(variant('czerwony', 'M'));
      shop.calls.length = 0;

      const again = await adapter.publishProduct(
        withParent(
          variant('czerwony', 'M', { externalProductId: first.externalProductId, price: { amount: 49.99, currency: 'PLN' } }),
          first.externalParentProductId!,
        ),
      );

      expect(again.externalProductId).toBe(first.externalProductId);
      expect(shop.writes().filter((c) => c.method === 'POST')).toEqual([]);
      expect(shop.stocks.get(first.externalVariantId!)).toMatchObject({ price: 49.99 });
    });

    it('should take over a row that already carries the choice when the earlier create answer was lost', async () => {
      const { shop, adapter, mapped } = setup();
      const seeded = seedOptions(shop);
      const productId = shop.addProduct({ group_id: seeded.groupId });
      const lost = shop.addStock(productId, { [seeded.kolor]: seeded.values.czerwony, [seeded.rozmiar]: seeded.values.M });
      mapped.clear();

      const result = await adapter.publishProduct(withParent(variant('czerwony', 'M'), productId));

      expect(result.externalVariantId).toBe(lost);
      expect(shop.writes().filter((c) => c.method === 'POST' && c.path === '/product-stocks')).toEqual([]);
    });

    it('should refuse, before any write, a variant whose choices another catalogue variant already uses', async () => {
      const { shop, adapter, mapped } = setup();
      const seeded = seedOptions(shop);
      const productId = shop.addProduct({ group_id: seeded.groupId });
      const taken = shop.addStock(productId, { [seeded.kolor]: seeded.values.czerwony, [seeded.rozmiar]: seeded.values.M });
      mapped.set(taken, 'ol_variant_other');

      const error = await refusal(adapter.publishProduct(withParent(variant('czerwony', 'M'), productId)));

      expect(error.errors[0]?.code).toBe('shoper_variant_choice_already_used');
      expect(shop.writes()).toEqual([]);
    });
  });

  describe('missing options and values', () => {
    it('should create a missing value in the existing option and report it', async () => {
      const { shop, adapter } = setup();
      const seeded = seedOptions(shop);

      const result = await adapter.publishProduct(variant('zielony', 'M'));

      const created = [...shop.values.values()].find((v) => (v.translations as Record<string, { value: string }>).pl_PL.value === 'zielony');
      expect(created).toMatchObject({ option_id: seeded.kolor });
      expect(result.warnings).toContain('Created the value "zielony" of the option "Kolor" in Shoper.');
      expect(shop.groups.size).toBe(1);
    });

    it('should find a value whatever its case and spacing, and create nothing', async () => {
      const { shop, adapter } = setup();
      seedOptions(shop);

      await adapter.publishProduct(variant(' Czerwony ', 'm'));

      expect(shop.values.size).toBe(4);
    });

    it('should create a new group with one stock option per choice when no group carries exactly these choices', async () => {
      const { shop, adapter } = setup();
      const other = shop.addGroup('Buty');
      shop.addOption(other, 'Rozmiar');

      const result = await adapter.publishProduct(variant('czerwony', 'M'));

      const created = [...shop.options.values()].filter((o) => o.group_id !== other);
      expect(created.map((o) => (o.translations as Record<string, { name: string }>).pl_PL.name)).toEqual(['Kolor', 'Rozmiar']);
      expect(created.every((o) => o.stock === '1')).toBe(true);
      expect(shop.writes().find((c) => c.path === '/options')?.body).toMatchObject({
        type: 'select',
        stock: true,
        required: true,
      });
      expect(result.warnings?.[0]).toMatch(/^Created the option group "Kolor \/ Rozmiar"/);
      // The existing "Buty" group got no new option.
      expect([...shop.options.values()].filter((o) => o.group_id === other)).toHaveLength(1);
    });

    it('should not reuse a group that has an option besides the product choices', async () => {
      const { shop, adapter } = setup();
      const seeded = seedOptions(shop);
      shop.addOption(seeded.groupId, 'Grawer', { stock: '0', type: 'text' });

      const result = await adapter.publishProduct(variant('czerwony', 'M'));

      const productGroup = shop.products.get(result.externalParentProductId!)!.group_id;
      expect(productGroup).not.toBe(seeded.groupId);
    });

    it('should name the values to add in the panel when Shoper refuses to create one', async () => {
      const { shop, adapter } = setup();
      seedOptions(shop);
      shop.refuse.set('POST /option-values', new ShoperApiError(400, 'invalid_request', 'Pole jest wymagane'));

      const error = await refusal(adapter.publishProduct(variant('zielony', 'XL')));

      expect(error.errors[0]?.code).toBe('shoper_variant_option_create_refused');
      expect(error.errors[0]?.message).toContain('Kolor: zielony, Rozmiar: XL');
      expect(error.errors[0]?.message).toContain('Shoper said:');
      expect(shop.writes().filter((c) => c.path === '/products')).toEqual([]);
    });

    it('should remove a new group again when one of its options cannot be created', async () => {
      const { shop } = setup();
      let optionPosts = 0;
      const original = shop.client();
      const client = {
        ...original,
        post: (path: string, body: unknown): Promise<unknown> => {
          if (path === '/options' && (optionPosts += 1) === 2) {
            return Promise.reject(new ShoperApiError(400, 'invalid_request', 'Typ nieobsługiwany'));
          }
          return original.post(path, body);
        },
      };
      const adapterWithFlakyOptions = new ShoperProductPublisherAdapter(
        client as unknown as typeof original,
        { get: () => Promise.resolve(MAP_CONTEXT) } as unknown as ShoperShopContextProvider,
        { id: 'conn-1', adapterKey: 'shoper.restapi.v1' } as unknown as Connection,
      );

      const error = await refusal(adapterWithFlakyOptions.publishProduct(variant('czerwony', 'M')));

      expect(error.errors[0]?.code).toBe('shoper_variant_option_create_refused');
      expect(shop.groups.size).toBe(0);
      expect(shop.options.size).toBe(0);
    });

    it('should wait instead of creating when another publish holds the option write guard', async () => {
      const cache: CachePort = {
        get: <T>() => Promise.resolve('someone-else' as unknown as T),
        set: () => Promise.resolve(),
        delete: () => Promise.resolve(),
      };
      const { shop, adapter } = setup({ cache });
      seedOptions(shop);

      await expect(adapter.publishProduct(variant('zielony', 'M'))).rejects.toBeInstanceOf(ContendedWriteError);
      expect(shop.writes()).toEqual([]);
    });
  });

  describe('safety when Shoper does not keep what was written', () => {
    it('should delete the new row and the new product when Shoper drops the choices from the row', async () => {
      const { shop, adapter } = setup();
      seedOptions(shop);
      shop.keepOptionsOnInsert = false;

      const error = await refusal(adapter.publishProduct(variant('czerwony', 'M')));

      expect(error.errors[0]?.code).toBe('shoper_variant_options_not_saved');
      expect(shop.products.size).toBe(0);
      expect([...shop.stocks.values()].filter((s) => s.extended === 1 || s.extended === '1')).toEqual([]);
    });

    it('should delete a product it just created when the variant row is refused', async () => {
      const { shop, adapter } = setup();
      seedOptions(shop);
      shop.refuse.set('POST /product-stocks', new ShoperApiError(400, 'invalid_request', "Wartość 'TS' już istnieje"));

      const error = await refusal(adapter.publishProduct(variant('czerwony', 'M')));

      expect(error.errors[0]?.message).toContain('już istnieje');
      expect(shop.products.size).toBe(0);
    });

    it('should refuse a parent bound to a group that cannot carry the choices, naming it', async () => {
      const { shop, adapter } = setup();
      const other = shop.addGroup('Buty');
      shop.addOption(other, 'Rozmiar');
      const productId = shop.addProduct({ group_id: other });

      const error = await refusal(adapter.publishProduct(withParent(variant('czerwony', 'M'), productId)));

      expect(error.errors[0]?.code).toBe('shoper_variant_group_mismatch');
      expect(error.errors[0]?.message).toContain(`option group ${other}`);
      expect(shop.writes()).toEqual([]);
    });

    it('should report a missing parent as the stale record core repairs', async () => {
      const { adapter } = setup();

      await expect(adapter.publishProduct(withParent(variant('czerwony', 'M'), '9999'))).rejects.toEqual(
        expect.objectContaining({ externalProductId: '9999' }),
      );
      await expect(adapter.publishProduct(withParent(variant('czerwony', 'M'), '9999'))).rejects.toBeInstanceOf(
        ProductPublishTargetNotFoundException,
      );
    });
  });

  describe('automatic publishing (keepShopState)', () => {
    it('should keep the stock and visibility of an existing product and row, and send the visibility back as read', async () => {
      const { shop, adapter } = setup();
      const seeded = seedOptions(shop);
      const productId = shop.addProduct({ group_id: seeded.groupId, translations: { pl_PL: { name: 'T', active: '0' } } });
      const rowId = shop.addStock(
        productId,
        { [seeded.kolor]: seeded.values.czerwony, [seeded.rozmiar]: seeded.values.M },
        { stock: 3, active: '0' },
      );

      const result = await adapter.publishProduct(
        withParent(variant('czerwony', 'M', { keepShopState: true, externalProductId: `${productId}:${rowId}` }), productId),
      );

      const rowWrite = shop.writes().find((c) => c.method === 'PUT' && c.path === `/product-stocks/${rowId}`)!;
      expect(rowWrite.body).not.toHaveProperty('stock');
      expect(rowWrite.body).not.toHaveProperty('active');
      const productWrite = shop.writes().find((c) => c.method === 'PUT' && c.path === `/products/${productId}`)!;
      expect(productWrite.body).toMatchObject({ translations: { pl_PL: { active: 0 } } });
      expect(shop.stocks.get(rowId)).toMatchObject({ stock: 3, active: '0', price: 59.99 });
      expect(result.status).toBe('draft');
    });

    it('should write the opening stock and switch on a NEW row under an existing product', async () => {
      const { shop, adapter } = setup();
      const seeded = seedOptions(shop);
      const productId = shop.addProduct({ group_id: seeded.groupId });

      const result = await adapter.publishProduct(withParent(variant('czerwony', 'M', { keepShopState: true }), productId));

      expect(shop.stocks.get(result.externalVariantId!)).toMatchObject({ stock: 7, active: 1 });
    });
  });

  describe('records published before', () => {
    it('should keep a variant published as a separate product before as that product, with a warning', async () => {
      const { shop, adapter } = setup();
      const productId = shop.addProduct();

      const result = await adapter.publishProduct(variant('czerwony', 'M', { externalProductId: productId }));

      expect(result.externalProductId).toBe(productId);
      expect(result.externalParentProductId).toBeUndefined();
      expect(result.warnings?.some((w) => w.includes('stays one'))).toBe(true);
    });

    it('should update a variant row whose product lost its other variants, keeping its choice', async () => {
      const { shop, adapter } = setup();
      const seeded = seedOptions(shop);
      const productId = shop.addProduct({ group_id: seeded.groupId });
      const choice = { [seeded.kolor]: seeded.values.czerwony, [seeded.rozmiar]: seeded.values.M };
      const rowId = shop.addStock(productId, choice);

      const result = await adapter.publishProduct(
        variant('czerwony', 'M', { variantGroup: undefined, externalProductId: `${productId}:${rowId}` }),
      );

      expect(result.externalProductId).toBe(`${productId}:${rowId}`);
      expect(shop.stocks.get(rowId)).toMatchObject({ options: choice, price: 59.99 });
      expect(shop.writes().filter((c) => c.method === 'POST')).toEqual([]);
    });
  });

  describe('status and visibility of a variant', () => {
    it('should read a variant as removed when its row is gone, and unpublished when its row was switched off', async () => {
      const { shop, adapter } = setup();
      const seeded = seedOptions(shop);
      const productId = shop.addProduct({ group_id: seeded.groupId });
      const rowId = shop.addStock(productId, { [seeded.kolor]: seeded.values.czerwony }, { active: '0' });

      await expect(adapter.getShopProductStatus(`${productId}:${rowId}`)).resolves.toEqual({
        publicationStatus: 'unpublished',
      });
      await expect(adapter.getShopVariationStatus(productId, `${productId}:9999`)).resolves.toEqual({
        publicationStatus: 'removed',
      });
    });

    it('should hide the whole product when given a variant id', async () => {
      const { shop, adapter } = setup();
      const productId = shop.addProduct();

      await adapter.setShopProductVisibility({ externalProductId: `${productId}:123`, visible: false });

      expect(shop.products.get(productId)).toMatchObject({ translations: { pl_PL: { active: 0 } } });
    });
  });
});
