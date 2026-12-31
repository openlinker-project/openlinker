/**
 * PrestaShop Product Publisher - one product with a choice of variants (#4728)
 *
 * Runs the publisher against an in-memory shop that keeps the rules of the real
 * webservice which matter here: a PUT stores every field left out as empty, the
 * first default combination marks the product, writing option values drops the
 * photos of the combination, and products and combinations are numbered apart.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher/__tests__
 */
import {
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
  isShopVariantGroupPublisher,
  type PublishProductCommand,
  type PublishProductVariantGroup,
} from '@openlinker/core/listings';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { PrestashopResourceNotFoundException } from '@openlinker/integrations-prestashop';
import type { CachePort } from '@openlinker/shared/cache';

import { PrestashopPermissionDeniedException } from '../../../../domain/exceptions/prestashop-permission-denied.exception';
import type { IPrestashopWebserviceClient } from '../../../http/prestashop-webservice.client.interface';
import type { PrestashopSalesCountryResolver } from '../../../provisioners/prestashop-sales-country.resolver';
import type { PrestashopTaxRateResolver } from '../../../provisioners/prestashop-tax-rate.resolver';
import { PrestashopProductPublisherAdapter } from '../prestashop-product-publisher.adapter';
import { readAssociationIds, readColumn, readLangText } from '../prestashop-webservice-body';

type Row = Record<string, unknown> & { id: string };

const GROUP_ID = 'ol_product_00000000000000000000000000004728';
const RATE_BY_GROUP: Record<number, number> = { 0: 0, 1: 0.23, 2: 0.08, 9: 0.23 };
const variantId = (key: string): string => `ol_variant_${key.padStart(32, '0')}`;

/** The webservice of one shop. Product ids start at 25 and combination ids too, on purpose. */
class FakeShop {
  readonly tables: Record<string, Map<string, Row>> = {
    products: new Map(),
    combinations: new Map(),
    product_options: new Map(),
    product_option_values: new Map(),
    product_features: new Map(),
    product_feature_values: new Map(),
    stock_availables: new Map(),
  };
  readonly images = new Map<string, string[]>();
  readonly writes: string[] = [];
  readonly denied = new Set<string>();
  uploads: string[] = [];
  private nextId: Record<string, number> = { products: 25, combinations: 25 };
  private nextImage = 1;

  rows(resource: string): Row[] {
    return [...this.tables[resource].values()];
  }

  seed(resource: string, row: Record<string, unknown>): Row {
    const id = String(row.id ?? this.takeId(resource));
    const stored = { ...row, id };
    this.tables[resource].set(id, stored);
    return stored;
  }

  client(): jest.Mocked<IPrestashopWebserviceClient> {
    return {
      getResource: jest.fn((resource: string, id: string | number) => {
        const row = this.tables[resource].get(String(id));
        return row === undefined
          ? Promise.reject(new PrestashopResourceNotFoundException(`no ${resource} ${id}`))
          : Promise.resolve(this.read(resource, row));
      }),
      listResources: jest.fn((resource: string, filters?: { custom?: Record<string, unknown> }) =>
        Promise.resolve(
          resource === 'configurations'
            ? [{ value: '9.0.2' }]
            : this.rows(resource)
                .filter((row) =>
                  Object.entries(filters?.custom ?? {}).every(
                    ([key, value]) => readColumn(row[key]) === String(value as string)
                  )
                )
                .map((row) => this.read(resource, row))
        )
      ),
      createResource: jest.fn((resource: string, body: Record<string, unknown>) => {
        if (this.denied.has(`${resource}:POST`)) {
          return Promise.reject(
            new PrestashopPermissionDeniedException(
              `no access to ${resource}`,
              resource,
              'POST',
              401
            )
          );
        }
        const id = this.takeId(resource);
        this.writes.push(`POST ${resource}`);
        return Promise.resolve(this.store(resource, id, body, undefined));
      }),
      updateResource: jest.fn(
        (resource: string, id: string | number, body: Record<string, unknown>) => {
          const before = this.tables[resource].get(String(id));
          if (before === undefined) {
            return Promise.reject(new PrestashopResourceNotFoundException(`no ${resource} ${id}`));
          }
          this.writes.push(`PUT ${resource}`);
          return Promise.resolve(this.store(resource, String(id), body, before));
        }
      ),
      uploadImage: jest.fn((path: string, _bytes: Uint8Array, _mime: string, filename: string) => {
        const productId = path.split('/').pop() as string;
        const id = String(this.nextImage++);
        this.images.set(productId, [...(this.images.get(productId) ?? []), id]);
        this.uploads.push(filename);
        return Promise.resolve({ id });
      }),
    } as unknown as jest.Mocked<IPrestashopWebserviceClient>;
  }

  private takeId(resource: string): string {
    const id = this.nextId[resource] ?? 1;
    this.nextId[resource] = id + 1;
    return String(id);
  }

  private read(resource: string, row: Row): Row {
    if (resource !== 'products') return row;
    const images = (this.images.get(row.id) ?? []).map((id) => ({ id }));
    const associations = row.associations as Record<string, unknown> | undefined;
    return { ...row, associations: { ...associations, images } };
  }

  private store(
    resource: string,
    id: string,
    body: Record<string, unknown>,
    before: Row | undefined
  ): Row {
    const { associations, ...fields } = body as { associations?: Record<string, unknown> };
    const kept = (before?.associations ?? {}) as Record<string, unknown>;
    const written = Object.fromEntries(
      Object.entries(associations ?? {}).map(([key, value]) => [
        key,
        readAssociationIds(value).map((entry) => ({ id: entry })),
      ])
    );
    const dropsPhotos = resource === 'combinations' && 'product_option_values' in written;
    const row: Row = {
      ...fields,
      id,
      associations: { ...kept, ...(dropsPhotos ? { images: [] } : {}), ...written },
    };
    this.tables[resource].set(id, row);
    if (before === undefined && resource === 'products') {
      this.seed('stock_availables', { id_product: id, id_product_attribute: '0', quantity: '0' });
    }
    if (before === undefined && resource === 'combinations') {
      const productId = String(row.id_product as string);
      this.seed('stock_availables', {
        id_product: productId,
        id_product_attribute: id,
        quantity: '0',
      });
      const product = this.tables.products.get(productId) as Row;
      if (readColumn(row.default_on) === '1') product.id_default_combination = id;
    }
    return row;
  }
}

class MemoryCache implements CachePort {
  readonly entries = new Map<string, unknown>();
  get<T>(key: string): Promise<T | null> {
    return Promise.resolve((this.entries.get(key) as T | undefined) ?? null);
  }
  set<T>(key: string, value: T): Promise<void> {
    this.entries.set(key, structuredClone(value));
    return Promise.resolve();
  }
  delete(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }
}

describe('PrestashopProductPublisherAdapter - variants (#4728)', () => {
  let shop: FakeShop;
  let client: jest.Mocked<IPrestashopWebserviceClient>;
  let cache: MemoryCache;
  let config: Record<string, unknown>;
  let fetchSpy: jest.SpyInstance;
  /** What core would have saved: internal id to external id. */
  let mappings: Map<string, string>;

  const make = (withCache = true): PrestashopProductPublisherAdapter =>
    new PrestashopProductPublisherAdapter(
      client,
      { id: 'conn-1', adapterKey: 'prestashop.webservice.v1', config } as unknown as Connection,
      undefined,
      {
        findTaxRulesGroupForRate: jest.fn((percent: number) =>
          Promise.resolve(percent === 23 ? 1 : 2)
        ),
        resolveTaxRulesGroupRate: jest.fn((group: number) =>
          Promise.resolve({ kind: 'resolved', rate: RATE_BY_GROUP[group], matchedBy: 'country' })
        ),
      } as unknown as PrestashopTaxRateResolver,
      {
        resolve: jest.fn().mockResolvedValue({ iso2: 'PL', countryId: 14, taxesEnabled: true }),
      } as unknown as PrestashopSalesCountryResolver,
      withCache ? cache : undefined
    );

  const group = (
    attributes: Record<string, string>,
    more: Partial<PublishProductVariantGroup> = {}
  ): PublishProductVariantGroup => ({
    groupId: GROUP_ID,
    attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })),
    groupAttributeValues: { Colour: ['Black', 'White'], Size: ['S', 'M', 'L'] },
    ...more,
  });

  const command = (
    key: string,
    attributes: Record<string, string>,
    more: Partial<PublishProductCommand> = {}
  ): PublishProductCommand => ({
    internalVariantId: variantId(key),
    sku: `TS-${key}`,
    connectionId: 'conn-1',
    destinationCategoryIds: ['12'],
    price: { amount: 123, currency: 'PLN' },
    taxRate: '23',
    stock: 5,
    status: 'published',
    content: { title: 'T-shirt' },
    variantGroup: group(attributes),
    ...more,
  });

  /** Publishes the way core does: the saved mappings go in, the new ones are saved. */
  async function publish(
    cmd: PublishProductCommand,
    adapter = make()
  ): Promise<Awaited<ReturnType<PrestashopProductPublisherAdapter['publishProduct']>>> {
    const result = await adapter.publishProduct({
      ...cmd,
      externalProductId: mappings.get(cmd.internalVariantId) ?? null,
      ...(cmd.variantGroup
        ? {
            variantGroup: {
              ...cmd.variantGroup,
              externalParentProductId: mappings.get(cmd.variantGroup.groupId) ?? null,
            },
          }
        : {}),
    });
    mappings.set(cmd.internalVariantId, result.externalProductId);
    if (cmd.variantGroup && result.externalParentProductId) {
      mappings.set(cmd.variantGroup.groupId, result.externalParentProductId);
    }
    return result;
  }

  const combination = (sku: string): Row => {
    const row = shop.rows('combinations').find((candidate) => candidate.reference === sku);
    if (row === undefined) throw new Error(`no combination ${sku}`);
    return row;
  };
  const product = (): Row => shop.rows('products')[0];
  const choices = (sku: string): string[] =>
    readAssociationIds((combination(sku).associations as Row).product_option_values).map((id) =>
      readLangText((shop.tables.product_option_values.get(id) as Row).name, '1')
    );
  const photosOf = (sku: string): string[] =>
    readAssociationIds((combination(sku).associations as Row).images);
  const stockOf = (combinationId: string): unknown =>
    shop.rows('stock_availables').find((row) => row.id_product_attribute === combinationId)
      ?.quantity;
  const refusal = async (attempt: Promise<unknown>): Promise<{ code: string; message: string }> => {
    const error: unknown = await attempt.then(
      () => undefined,
      (reason: unknown) => reason
    );
    expect(error).toBeInstanceOf(ProductPublishRejectedException);
    return (error as ProductPublishRejectedException).errors[0] as {
      code: string;
      message: string;
    };
  };

  beforeEach(() => {
    shop = new FakeShop();
    client = shop.client();
    cache = new MemoryCache();
    config = { langId: 1 };
    mappings = new Map();
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(3)),
      headers: { get: () => 'image/jpeg' },
    } as unknown as Response);
  });

  afterEach(() => fetchSpy.mockRestore());

  it('should declare that it groups variants', () => {
    const adapter = make();
    expect(isShopVariantGroupPublisher(adapter) && adapter.publishesVariantGroups()).toBe(true);
  });

  describe('one product with a choice', () => {
    it('should publish every variant as a combination of one product', async () => {
      await publish(command('BLK-M', { Colour: 'Black', Size: 'M' }));
      await publish(command('BLK-L', { Colour: 'Black', Size: 'L' }));
      await publish(command('WHT-M', { Colour: 'White', Size: 'M' }));

      expect(shop.rows('products')).toHaveLength(1);
      expect(product()).toMatchObject({ product_type: 'combinations', active: '1' });
      expect(product().reference).toBeUndefined();
      expect(choices('TS-BLK-M')).toEqual(['Black', 'M']);
      expect(choices('TS-BLK-L')).toEqual(['Black', 'L']);
      expect(choices('TS-WHT-M')).toEqual(['White', 'M']);
      expect(shop.rows('product_options')).toHaveLength(2);
      expect(shop.rows('product_option_values')).toHaveLength(4);
    });

    it('should use the attribute groups and values the shop has', async () => {
      shop.seed('product_options', { id: '3', name: 'Size' });
      shop.seed('product_option_values', { id: '7', id_attribute_group: '4', name: 'M' });
      shop.seed('product_option_values', { id: '8', id_attribute_group: '3', name: 'M' });

      await publish(command('M', { Size: 'M' }));

      expect(shop.writes).not.toContain('POST product_options');
      expect(shop.writes).not.toContain('POST product_option_values');
      expect(
        readAssociationIds((combination('TS-M').associations as Row).product_option_values)
      ).toEqual(['8']);
    });

    it('should make only the first combination the default one', async () => {
      await publish(command('S', { Size: 'S' }));
      await publish(command('M', { Size: 'M' }));
      await publish(command('S', { Size: 'S' }));

      expect(combination('TS-S').default_on).toBe('1');
      expect(combination('TS-M').default_on).toBeUndefined();
      expect(product().id_default_combination).toBe(combination('TS-S').id);
    });

    it('should name the product and the combination in the ids it returns', async () => {
      const result = await publish(command('M', { Size: 'M' }));

      expect(result).toMatchObject({
        externalProductId: '25:25',
        externalParentProductId: '25',
        externalVariantId: '25',
        status: 'published',
      });
    });

    it('should create nothing on a second publish', async () => {
      await publish(command('S', { Size: 'S' }));
      await publish(command('M', { Size: 'M' }));
      shop.writes.length = 0;

      const again = await publish(command('M', { Size: 'M' }));

      expect(again.externalProductId).toBe('25:26');
      expect(shop.writes.filter((write) => write.startsWith('POST'))).toEqual([]);
    });

    it('should find the product and the combination of an attempt whose links were not saved', async () => {
      await publish(command('M', { Size: 'M' }));
      mappings.clear();

      const retry = await publish(command('M', { Size: 'M' }));

      expect(retry.externalProductId).toBe('25:25');
      expect(shop.rows('products')).toHaveLength(1);
      expect(shop.rows('combinations')).toHaveLength(1);
    });

    it('should keep a new product hidden when the key may not create combinations', async () => {
      shop.denied.add('combinations:POST');

      await expect(publish(command('M', { Size: 'M' }))).rejects.toThrow();

      expect(product().active).toBe('0');
    });

    it('should publish a draft as a hidden product', async () => {
      const result = await publish(command('M', { Size: 'M' }, { status: 'draft' }));

      expect(result.status).toBe('draft');
      expect(product().active).toBe('0');
    });

    it('should keep what the seller set on the product and on the combination', async () => {
      await publish(command('M', { Size: 'M' }));
      product().id_manufacturer = '4';
      combination('TS-M').wholesale_price = '20.000000';

      await publish(command('M', { Size: 'M' }));

      expect(product().id_manufacturer).toBe('4');
      expect(combination('TS-M').wholesale_price).toBe('20.000000');
    });
  });

  describe('price, weight and tax', () => {
    it('should store the price and the weight of a variant as a difference to the product', async () => {
      await publish(command('S', { Size: 'S' }, { weight: 1 }));
      await publish(
        command('M', { Size: 'M' }, { weight: 0.75, price: { amount: 147.6, currency: 'PLN' } })
      );

      expect(product()).toMatchObject({ price: '100.000000', weight: '1.000000' });
      expect(combination('TS-S')).toMatchObject({ price: '0.000000', weight: '0.000000' });
      expect(combination('TS-M')).toMatchObject({ price: '20.000000', weight: '-0.250000' });
    });

    it('should not change the price of the others when one variant changes its price', async () => {
      await publish(command('S', { Size: 'S' }));
      await publish(command('M', { Size: 'M' }));

      await publish(command('S', { Size: 'S' }, { price: { amount: 61.5, currency: 'PLN' } }));

      expect(product().price).toBe('100.000000');
      expect(combination('TS-S').price).toBe('-50.000000');
      expect(combination('TS-M').price).toBe('0.000000');
    });

    it('should count from the price the product has now', async () => {
      await publish(command('S', { Size: 'S' }));
      product().price = '80.000000';

      await publish(command('S', { Size: 'S' }));

      expect(combination('TS-S').price).toBe('20.000000');
    });

    it('should refuse a variant with another tax rate and write nothing', async () => {
      await publish(command('S', { Size: 'S' }));
      shop.writes.length = 0;

      const { code, message } = await refusal(
        publish(command('M', { Size: 'M' }, { taxRate: '8' }))
      );

      expect(code).toBe('VARIANT_TAX_RATE_CONFLICT');
      expect(message).toContain('8%');
      expect(message).toContain('23%');
      expect(shop.writes).toEqual([]);
    });

    it('should accept another tax-rule group with the same rate and keep the one in the shop', async () => {
      await publish(command('S', { Size: 'S' }));
      product().id_tax_rules_group = '9';

      await publish(command('M', { Size: 'M' }));

      expect(product().id_tax_rules_group).toBe('9');
    });

    it('should change the tax rule when the product has no other variant', async () => {
      await publish(command('S', { Size: 'S' }));

      await publish(command('S', { Size: 'S' }, { taxRate: '8' }));

      expect(product().id_tax_rules_group).toBe('2');
      expect(combination('TS-S').price).toBe('13.888889');
    });
  });

  describe('stock and visibility the shop owns (keepShopState, #4730)', () => {
    const keep = { keepShopState: true };
    const BLACK_M = { Colour: 'Black', Size: 'M' };
    const BLACK_L = { Colour: 'Black', Size: 'L' };
    const single = (more: Partial<PublishProductCommand> = {}): PublishProductCommand =>
      command('MUG', {}, { variantGroup: undefined, ...more });
    const setStock = (combinationId: string, quantity: string): void => {
      const row = shop
        .rows('stock_availables')
        .find((candidate) => candidate.id_product_attribute === combinationId) as Row;
      row.quantity = quantity;
    };

    it('should write both on a product and a combination it creates', async () => {
      const result = await publish(command('BLK-M', BLACK_M, { ...keep, stock: 5 }));

      expect(result.status).toBe('published');
      expect(product().active).toBe('1');
      expect(stockOf('25')).toBe('5');
    });

    it('should leave both alone when it updates a combination', async () => {
      await publish(command('BLK-M', BLACK_M, { ...keep, stock: 5 }));
      setStock('25', '3');
      product().active = '0';

      const result = await publish(
        command('BLK-M', BLACK_M, { ...keep, stock: 5, price: { amount: 246, currency: 'PLN' } })
      );

      expect(stockOf('25')).toBe('3');
      expect(product().active).toBe('0');
      expect(result.status).toBe('draft');
      expect(combination('TS-BLK-M').price).toBe('100.000000');
    });

    it('should stock a new combination and leave the visibility of its product alone', async () => {
      await publish(command('BLK-M', BLACK_M, { ...keep, stock: 5 }));
      setStock('25', '3');
      product().active = '0';

      const result = await publish(command('BLK-L', BLACK_L, { ...keep, stock: 7 }));

      expect(stockOf('26')).toBe('7');
      expect(stockOf('25')).toBe('3');
      expect(product().active).toBe('0');
      expect(result.status).toBe('draft');
    });

    it('should finish the records of an attempt whose links were not saved', async () => {
      await publish(command('BLK-M', BLACK_M, { ...keep, stock: 5 }));
      setStock('25', '0');
      product().active = '0';
      mappings.clear();

      const result = await publish(command('BLK-M', BLACK_M, { ...keep, stock: 5 }));

      expect(shop.rows('products')).toHaveLength(1);
      expect(stockOf('25')).toBe('5');
      expect(result.status).toBe('published');
    });

    it('should follow the same rule for a product without variants', async () => {
      await publish(single({ ...keep, stock: 5 }));
      expect(stockOf('0')).toBe('5');
      setStock('0', '1');
      product().active = '0';

      const result = await publish(single({ ...keep, stock: 5 }));

      expect(stockOf('0')).toBe('1');
      expect(product().active).toBe('0');
      expect(result.status).toBe('draft');
    });

    it('should write both on every publish of an operator', async () => {
      await publish(command('BLK-M', BLACK_M, { ...keep, stock: 5 }));
      await publish(single({ ...keep, stock: 5 }));
      for (const row of shop.rows('products')) row.active = '0';

      await publish(command('BLK-M', BLACK_M, { stock: 9 }));
      await publish(single({ stock: 8 }));

      expect(shop.rows('products').map((row) => row.active)).toEqual(['1', '1']);
      expect(stockOf('25')).toBe('9');
      expect(shop.rows('stock_availables').find((row) => row.id_product === '26')?.quantity).toBe(
        '8'
      );
    });

    it('should say when the opening stock could not be set', async () => {
      client.updateResource.mockImplementationOnce(() =>
        Promise.reject(new Error('the shop did not answer'))
      );

      const result = await publish(command('BLK-M', BLACK_M, { ...keep, stock: 5 }));

      expect(result.warnings).toEqual([
        expect.stringContaining(
          'stock: could not set the stock of this variant to 5 in the shop - the shop did not answer'
        ),
      ]);
    });
  });

  describe('stock, SKU and barcode', () => {
    it('should set the stock of the combination and not of another row', async () => {
      await publish(command('S', { Size: 'S' }, { stock: 4 }));
      await publish(command('M', { Size: 'M' }, { stock: 9 }));

      expect(stockOf(combination('TS-S').id)).toBe('4');
      expect(stockOf(combination('TS-M').id)).toBe('9');
      expect(stockOf('0')).toBe('0');
    });

    it('should refuse a SKU another variant of the product has, before it creates a combination', async () => {
      await publish(command('S', { Size: 'S' }));

      const { code, message } = await refusal(
        publish(command('M', { Size: 'M' }, { sku: 'TS-S' }))
      );

      expect(code).toBe('SKU_ALREADY_USED');
      expect(message).toContain('a variant of product 25 "T-shirt"');
      expect(shop.rows('combinations')).toHaveLength(1);
    });

    it('should not create the product when its first variant is refused', async () => {
      shop.seed('products', { id: '3', reference: 'TS-M', name: 'Cap' });

      await refusal(publish(command('M', { Size: 'M' })));

      expect(shop.rows('products')).toHaveLength(1);
    });

    it('should leave out a 14-digit barcode, which no version stores on a combination', async () => {
      const result = await publish(command('M', { Size: 'M' }, { barcode: '15901234123454' }));

      expect(combination('TS-M').ean13).toBeUndefined();
      expect(result.warnings).toEqual([expect.stringContaining('at most 13 on a variant')]);
    });

    it('should write a 13-digit barcode', async () => {
      await publish(command('M', { Size: 'M' }, { barcode: '5901234123457' }));

      expect(combination('TS-M').ean13).toBe('5901234123457');
    });
  });

  describe('choices', () => {
    it('should refuse a second variant with the same choices', async () => {
      await publish(command('A', { Colour: 'Black', Size: 'M' }));

      const { code, message } = await refusal(
        publish(command('B', { Size: 'M', Colour: 'Black' }))
      );

      expect(code).toBe('VARIANT_CHOICE_ALREADY_USED');
      expect(message).toContain('SKU "TS-A"');
    });

    it('should change the choice of a variant and keep its photos', async () => {
      const photo = 'https://cdn.example/black.jpg';
      await publish(
        command(
          'A',
          {},
          { variantGroup: group({ Size: 'M' }, { imageUrls: [photo], ownImageUrls: [photo] }) }
        )
      );
      const before = photosOf('TS-A');

      await publish(command('A', { Size: 'L' }));

      expect(choices('TS-A')).toEqual(['L']);
      expect(before).toHaveLength(1);
      expect(photosOf('TS-A')).toEqual(before);
    });

    it('should keep the choice when the catalogue has only this variant left', async () => {
      await publish(command('A', { Size: 'M' }));

      const result = await publish(command('A', {}, { variantGroup: undefined, stock: 2 }));

      expect(result.externalProductId).toBe('25:25');
      expect(choices('TS-A')).toEqual(['M']);
      expect(stockOf('25')).toBe('2');
    });

    it('should publish a variant without an attribute as a separate product, with a warning', async () => {
      const result = await publish(command('A', {}));

      expect(result.externalProductId).toBe('25');
      expect(result.externalParentProductId).toBeUndefined();
      expect(product().reference).toBe('TS-A');
      expect(result.warnings).toEqual([expect.stringContaining('no attribute for this variant')]);
    });
  });

  describe('a variant that is already a separate product', () => {
    beforeEach(() => {
      shop.seed('products', { id: '12', state: '1', reference: 'TS-S', name: 'T-shirt' });
      shop.seed('stock_availables', { id_product: '12', id_product_attribute: '0', quantity: '1' });
      mappings.set(variantId('S'), '12');
    });

    it('should update it there, say so, and group only the new variants', async () => {
      const separate = await publish(command('S', { Size: 'S' }));
      const grouped = await publish(command('M', { Size: 'M' }));

      expect(separate.externalProductId).toBe('12');
      expect(separate.externalParentProductId).toBeUndefined();
      expect(separate.warnings).toEqual([
        expect.stringContaining('already a separate product in the shop (product 12)'),
      ]);
      expect(grouped.externalProductId).toBe('25:25');
      expect(shop.rows('combinations')).toHaveLength(1);
    });

    it.each([
      [true, ['Size']],
      [undefined, []],
    ])(
      'should send its choices as features only when the connection sends attributes (%s)',
      async (sendUnmappedAttributes, expected) => {
        config = { langId: 1, sendUnmappedAttributes };

        await publish(command('S', { Size: 'S' }));

        const features = shop.rows('product_features').map((row) => readLangText(row.name, '1'));
        expect(features).toEqual(expected);
      }
    );

    it('should recognise one whose link was never saved', async () => {
      mappings.clear();
      shop.seed('products', { id: '12', state: '1', supplier_reference: variantId('S') });

      const result = await publish(command('S', { Size: 'S' }));

      expect(result.externalProductId).toBe('12');
      expect(shop.rows('combinations')).toEqual([]);
    });
  });

  describe('records deleted in the shop', () => {
    beforeEach(async () => {
      await publish(command('S', { Size: 'S' }));
      await publish(command('M', { Size: 'M' }));
    });

    const missingId = async (attempt: Promise<unknown>): Promise<string> => {
      const error: unknown = await attempt.then(
        () => undefined,
        (reason: unknown) => reason
      );
      expect(error).toBeInstanceOf(ProductPublishTargetNotFoundException);
      return (error as ProductPublishTargetNotFoundException).externalProductId;
    };

    it('should name the combination that is gone', async () => {
      shop.tables.combinations.delete('26');

      expect(await missingId(publish(command('M', { Size: 'M' })))).toBe('25:26');
    });

    it('should name the product that is gone', async () => {
      shop.tables.products.delete('25');

      expect(await missingId(publish(command('M', { Size: 'M' })))).toBe('25');
    });

    it('should name the combination when a sibling already made a new product', async () => {
      shop.tables.products.delete('25');
      shop.tables.combinations.clear();
      mappings.delete(GROUP_ID);
      mappings.delete(variantId('S'));
      const recreated = await publish(command('S', { Size: 'S' }));

      expect(recreated.externalParentProductId).toBe('26');
      expect(await missingId(publish(command('M', { Size: 'M' })))).toBe('25:26');
    });
  });

  describe('photos', () => {
    const shared = 'https://cdn.example/chart.jpg';
    const black = 'https://cdn.example/black.jpg';
    const white = 'https://cdn.example/white.jpg';
    const withPhotos = (
      key: string,
      attributes: Record<string, string>,
      own: string[]
    ): PublishProductCommand =>
      command(key, attributes, {
        content: { title: 'T-shirt', imageUrls: [shared, black] },
        variantGroup: group(attributes, {
          imageUrls: [...own, shared],
          ...(own.length > 0 ? { ownImageUrls: own } : {}),
        }),
      });

    it('should give each variant its own photo and upload a shared one once', async () => {
      await publish(withPhotos('BLK-S', { Colour: 'Black', Size: 'S' }, [black]));
      await publish(withPhotos('BLK-M', { Colour: 'Black', Size: 'M' }, [black]));
      await publish(withPhotos('WHT-S', { Colour: 'White', Size: 'S' }, [white]));

      expect(shop.uploads).toEqual(['chart.jpg', 'black.jpg', 'white.jpg']);
      expect(photosOf('TS-BLK-S')).toEqual(['2']);
      expect(photosOf('TS-BLK-M')).toEqual(['2']);
      expect(photosOf('TS-WHT-S')).toEqual(['3']);
    });

    it('should assign no photo to a variant without its own, so it shows the gallery', async () => {
      await publish(withPhotos('S', { Size: 'S' }, []));

      expect(shop.uploads).toEqual(['chart.jpg', 'black.jpg']);
      expect(photosOf('TS-S')).toEqual([]);
    });

    it('should upload nothing on a second publish', async () => {
      await publish(withPhotos('BLK-S', { Size: 'S' }, [black]));
      shop.uploads = [];

      await publish(withPhotos('BLK-S', { Size: 'S' }, [black]));

      expect(shop.uploads).toEqual([]);
      expect(photosOf('TS-BLK-S')).toEqual(['2']);
    });

    it('should not reuse a photo the seller deleted', async () => {
      await publish(withPhotos('BLK-S', { Size: 'S' }, [black]));
      shop.images.set('25', ['1']);

      await publish(withPhotos('BLK-M', { Size: 'M' }, [black]));

      expect(photosOf('TS-BLK-M')).toEqual(['3']);
    });

    it('should still give a variant its photo when there is no cache', async () => {
      await publish(withPhotos('BLK-S', { Size: 'S' }, [black]), make(false));
      await publish(withPhotos('BLK-M', { Size: 'M' }, [black]), make(false));

      expect(photosOf('TS-BLK-M')).toEqual(['3']);
    });

    it('should assign the photos the operator picked to the variant', async () => {
      await publish(
        command('S', { Size: 'S' }, { content: { title: 'T-shirt', imageUrls: [white] } })
      );

      expect(photosOf('TS-S')).toEqual(['1']);
    });

    it('should publish the variant with a warning when its photo cannot be read', async () => {
      fetchSpy.mockRejectedValue(new Error('ECONNREFUSED'));

      const result = await publish(withPhotos('BLK-S', { Size: 'S' }, [black]));

      expect(result.externalProductId).toBe('25:25');
      expect(photosOf('TS-BLK-S')).toEqual([]);
      expect(result.warnings).toHaveLength(2);
    });
  });

  it('should hide the whole product when it gets the id of a variant', async () => {
    await publish(command('M', { Size: 'M' }));

    await make().setShopProductVisibility({ externalProductId: '25:25', visible: false });

    expect(product().active).toBe('0');
  });
});
