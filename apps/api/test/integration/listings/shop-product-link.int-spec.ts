/**
 * Shop Product Link Integration Test (#4729)
 *
 * The comparison and the approval decide with raw SQL over five tables, so their rules
 * are proven here against real Postgres, through the services: what is suggested, what is
 * left unclear, which mappings an approval writes, and that a check continues where it
 * stopped.
 *
 * @module apps/api/test/integration/listings
 */
import {
  ADAPTER_FACTORY_RESOLVER_TOKEN,
  ADAPTER_REGISTRY_TOKEN,
  type AdapterFactoryResolverService,
  type AdapterRegistryPort,
} from '@openlinker/core/integrations';
import {
  type IShopProductLinkRunService,
  type IShopProductLinkService,
  SHOP_PRODUCT_LINK_REPOSITORY_TOKEN,
  SHOP_PRODUCT_LINK_RUN_SERVICE_TOKEN,
  SHOP_PRODUCT_LINK_SERVICE_TOKEN,
  type ShopProductLinkView,
  type ShopProductListItem,
  type ShopProductPage,
} from '@openlinker/core/listings';
import { ORDER_ITEM_REF_RESOLVER_SERVICE_TOKEN } from '@openlinker/core/orders';

import { createTestConnection } from '../helpers/test-connection.helper';
import {
  getTestHarness,
  type IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from '../setup';

const SHOP_ADAPTER_KEY = 'shop-product-link.test.v1';
const SHOP_PLATFORM = 'shop-product-link-test';
const MINUTE = { maxDurationMs: 60_000 };

describe('Shop Product Link Integration (#4729)', () => {
  let harness: IntegrationTestHarness;
  let service: IShopProductLinkService;
  let runs: IShopProductLinkRunService;
  let links: {
    keepsVariantsSeparate(connectionId: string, productId: string): Promise<boolean>;
  };
  let master: string;
  let shop: string;
  let listShopProducts: jest.Mock<Promise<ShopProductPage>, [{ cursor: string | null }]>;

  const query = <T>(sql: string, params: unknown[] = []): Promise<T> =>
    harness.getDataSource().query(sql, params);

  beforeAll(async () => {
    harness = await getTestHarness();
    const app = harness.getApp();
    service = app.get(SHOP_PRODUCT_LINK_SERVICE_TOKEN, { strict: false });
    runs = app.get(SHOP_PRODUCT_LINK_RUN_SERVICE_TOKEN, { strict: false });
    links = app.get(SHOP_PRODUCT_LINK_REPOSITORY_TOKEN, { strict: false });
    app.get<AdapterRegistryPort>(ADAPTER_REGISTRY_TOKEN).register({
      adapterKey: SHOP_ADAPTER_KEY,
      platformType: SHOP_PLATFORM,
      supportedCapabilities: ['ProductPublisher'],
      displayName: 'Shop (integration test)',
      version: '0.0.0-test',
      isDefault: true,
    });
    app
      .get<AdapterFactoryResolverService>(ADAPTER_FACTORY_RESOLVER_TOKEN)
      .registerFactory(SHOP_ADAPTER_KEY, {
        createCapabilityAdapter: <T>(): Promise<T> =>
          Promise.resolve({ publishProduct: jest.fn(), listShopProducts } as unknown as T),
      });
  });

  beforeEach(async () => {
    listShopProducts = jest.fn<Promise<ShopProductPage>, [{ cursor: string | null }]>();
    const dataSource = harness.getDataSource();
    master = (
      await createTestConnection(dataSource, {
        platformType: 'prestashop',
        name: 'Catalogue',
        enabledCapabilities: ['ProductMaster'],
      })
    ).id;
    shop = (
      await createTestConnection(dataSource, {
        platformType: SHOP_PLATFORM,
        name: 'Shop',
        adapterKey: SHOP_ADAPTER_KEY,
        enabledCapabilities: ['ProductPublisher'],
        config: { masterCatalogConnectionId: master },
      })
    ).id;
  });

  afterEach(() => resetTestHarness());
  afterAll(() => teardownTestHarness());

  async function map(
    entityType: string,
    externalId: string,
    internalId: string,
    connectionId = shop
  ): Promise<void> {
    await query(
      `INSERT INTO identifier_mappings
         ("entityType", "internalId", "externalId", "platformType", "connectionId")
       VALUES ($1, $2, $3, $4, $5)`,
      [
        entityType,
        internalId,
        externalId,
        connectionId === shop ? SHOP_PLATFORM : 'prestashop',
        connectionId,
      ]
    );
  }

  /** A catalogue product. Each variant id is its SKU too, unless `codes` says otherwise. */
  async function product(
    id: string,
    variantIds: string[],
    codes: { sku?: string | null; ean?: string } = {}
  ): Promise<void> {
    await query(`INSERT INTO products (id, name, price, currency) VALUES ($1, $2, 10, 'PLN')`, [
      id,
      `Name of ${id}`,
    ]);
    for (const variantId of variantIds) {
      await query(
        `INSERT INTO product_variants (id, "productId", sku, ean) VALUES ($1, $2, $3, $4)`,
        [variantId, id, codes.sku === undefined ? variantId : codes.sku, codes.ean ?? null]
      );
    }
    await map('Product', `ext-${id}`, id, master);
  }

  function inShop(
    externalProductId: string,
    overrides: Partial<ShopProductListItem> = {}
  ): ShopProductListItem {
    return {
      externalProductId,
      externalParentProductId: null,
      externalVariantId: null,
      name: `Shop ${externalProductId}`,
      variantName: null,
      sku: null,
      barcode: null,
      url: null,
      ...overrides,
    };
  }

  const checkId = async (): Promise<string> =>
    (await service.getOverview(shop)).check?.checkId ?? '';

  const work = async (): Promise<string> =>
    runs.run({ connectionId: shop, checkId: await checkId() }, MINUTE);

  /** One whole check of a shop that holds `items`. */
  async function check(...items: ShopProductListItem[]): Promise<void> {
    listShopProducts.mockResolvedValue({ items, nextCursor: null });
    await service.startCheck(shop, { resume: false });
    expect(await work()).toBe('done');
  }

  /** Each shop product with what was decided about it. */
  async function decisions(): Promise<Record<string, unknown>> {
    const views = await service.list(shop, { limit: 100, offset: 0 });
    return Object.fromEntries(
      views.map(({ link }) => [
        link.externalProductId,
        [link.status, link.reason ?? link.variantId].filter((part) => part !== null).join(' '),
      ])
    );
  }

  async function row(externalProductId: string): Promise<ShopProductLinkView> {
    const views = await service.list(shop, { limit: 100, offset: 0 });
    const found = views.find(({ link }) => link.externalProductId === externalProductId);
    if (found === undefined) {
      throw new Error(`No row for ${externalProductId}`);
    }
    return found;
  }

  const approve = async (externalProductId: string, variantId?: string): Promise<unknown> =>
    service.approve(shop, [{ linkId: (await row(externalProductId)).link.id, variantId }], null);

  /** `entity external -> internal` for every mapping of the shop. */
  const mappings = async (): Promise<string[]> =>
    (
      await query<{ line: string }[]>(
        `SELECT "entityType" || ' ' || "externalId" || ' -> ' || "internalId" AS line
         FROM identifier_mappings WHERE "connectionId" = $1 ORDER BY 1`,
        [shop]
      )
    ).map(({ line }) => line);

  it('should suggest a clear match by SKU, then by barcode, and link nothing by itself', async () => {
    await product('p1', ['A']);
    await product('p2', ['B'], { sku: null, ean: '0012345678905' });

    await check(
      inShop('1', { sku: ' A ' }),
      // The same number in the shorter form the shop keeps.
      inShop('2', { sku: 'other', barcode: '012345678905' }),
      inShop('3', { sku: 'nobody' })
    );

    expect(await decisions()).toEqual({ '1': 'suggested A', '2': 'suggested B', '3': 'unmatched' });
    expect((await row('1')).variants).toMatchObject([
      { variantId: 'A', productName: 'Name of p1' },
    ]);
    expect(await mappings()).toEqual([]);
    expect(await service.listAttention()).toMatchObject([
      { connectionId: shop, connectionName: 'Shop', suggested: 2 },
    ]);
  });

  it('should leave a match unclear when it could be wrong', async () => {
    await product('p1', ['twice-in-shop']);
    await product('p2', ['x1'], { sku: 'twice-in-catalogue' });
    await product('p3', ['x2'], { sku: 'twice-in-catalogue' });
    await product('p4', ['both-codes'], { ean: '5901234123457' });
    await product('p5', ['taken']);
    await map('ShopProduct', '900', 'taken');

    await check(
      inShop('1', { sku: 'twice-in-shop' }),
      inShop('2', { sku: 'twice-in-shop' }),
      inShop('3', { sku: 'twice-in-catalogue' }),
      inShop('4', { sku: 'both-codes' }),
      inShop('5', { barcode: '5901234123457' }),
      inShop('6', { sku: 'taken' })
    );

    expect(await decisions()).toEqual({
      '1': 'unclear several-in-shop',
      '2': 'unclear several-in-shop',
      '3': 'unclear several-in-catalogue',
      '4': 'unclear several-in-shop',
      '5': 'unclear several-in-shop',
      '6': 'unclear linked-elsewhere',
    });
  });

  it('should leave a match unclear when the shop groups the choices differently', async () => {
    await product('spread', ['S1', 'S2']);
    await product('mixed-1', ['M1', 'M1b']);
    await product('mixed-2', ['M2', 'M2b']);
    await product('single', ['ONE']);
    await product('same', ['OK1', 'OK2']);

    await check(
      inShop('11', { sku: 'S1', externalParentProductId: '10' }),
      inShop('21', { sku: 'S2', externalParentProductId: '20' }),
      inShop('31', { sku: 'M1', externalParentProductId: '30' }),
      inShop('32', { sku: 'M2', externalParentProductId: '30' }),
      inShop('41', { sku: 'ONE', externalParentProductId: '40' }),
      inShop('51', { sku: 'OK1', externalParentProductId: '50' }),
      inShop('52', { sku: 'OK2', externalParentProductId: '50' })
    );

    expect(await decisions()).toEqual({
      '11': 'unclear different-variants',
      '21': 'unclear different-variants',
      '31': 'unclear different-variants',
      '32': 'unclear different-variants',
      '41': 'unclear different-variants',
      '51': 'suggested OK1',
      '52': 'suggested OK2',
    });
  });

  it('should ignore a deleted variant and one of another catalogue', async () => {
    await product('p1', ['deleted']);
    await query(`UPDATE product_variants SET "isStale" = true WHERE id = 'deleted'`);
    await product('p2', ['foreign']);
    await query(`DELETE FROM identifier_mappings WHERE "internalId" = 'p2'`);

    await check(inShop('1', { sku: 'deleted' }), inShop('2', { sku: 'foreign' }));

    expect(await decisions()).toEqual({ '1': 'unmatched', '2': 'unmatched' });
  });

  it('should write the mappings a publish writes, and take them back', async () => {
    await product('p1', ['V1', 'V2']);
    await check(
      inShop('5:51', { sku: 'V1', externalParentProductId: '5', externalVariantId: '51' }),
      inShop('5:52', { sku: 'V2', externalParentProductId: '5', externalVariantId: '52' })
    );
    await query(
      `INSERT INTO catalogue_stream_items ("connectionId", "internalVariantId", fingerprint)
       VALUES ($1, 'V1', 'earlier')`,
      [shop]
    );

    expect(await approve('5:51')).toEqual({ linked: 1, refused: 0 });
    expect(await mappings()).toEqual([
      'ShopProduct 5 -> p1',
      'ShopProduct 5:51 -> V1',
      'ShopProductVariant 51 -> V1',
    ]);
    expect(await query(`SELECT 1 FROM catalogue_stream_items`)).toEqual([]);
    // What an order of this shop names is the variant again.
    expect(
      await harness
        .getApp()
        .get<{ tryResolve(shopId: string, ref: { type: string; externalId: string }): unknown }>(
          ORDER_ITEM_REF_RESOLVER_SERVICE_TOKEN,
          { strict: false }
        )
        .tryResolve(shop, { type: 'variant', externalId: '51' })
    ).toMatchObject({ resolved: true, internalProductId: 'p1', internalVariantId: 'V1' });

    await approve('5:52');
    await service.unlink(shop, (await row('5:51')).link.id);
    // The other choice is still in the shop, so the parent stays.
    expect(await mappings()).toEqual([
      'ShopProduct 5 -> p1',
      'ShopProduct 5:52 -> V2',
      'ShopProductVariant 52 -> V2',
    ]);
    await service.unlink(shop, (await row('5:52')).link.id);
    expect(await mappings()).toEqual([]);
    expect(await decisions()).toEqual({ '5:51': 'suggested V1', '5:52': 'suggested V2' });
  });

  it('should refuse an approval when a publish took the variant after the check', async () => {
    await product('p1', ['A']);
    await check(inShop('1', { sku: 'A' }));
    await map('ShopProduct', '77', 'A');

    expect(await approve('1')).toEqual({ linked: 0, refused: 1 });
    expect(await decisions()).toEqual({ '1': 'unclear linked-elsewhere' });
    expect(await mappings()).toEqual(['ShopProduct 77 -> A']);
  });

  it('should let an operator pick one of several, and go back to that question on unlink', async () => {
    await product('p1', ['x1'], { sku: 'SAME' });
    await product('p2', ['x2'], { sku: 'SAME' });
    await check(inShop('1', { sku: 'SAME' }));

    expect(await approve('1')).toEqual({ linked: 0, refused: 1 });
    expect(await approve('1', 'x2')).toEqual({ linked: 1, refused: 0 });
    expect(await mappings()).toEqual(['ShopProduct 1 -> x2']);

    await service.unlink(shop, (await row('1')).link.id);
    expect(await decisions()).toEqual({ '1': 'unclear several-in-catalogue' });
  });

  it('should link every clear pair in the background and leave the unclear ones', async () => {
    await product('p1', ['A']);
    await product('p2', ['B']);
    await check(inShop('1', { sku: 'A' }), inShop('2', { sku: 'B' }), inShop('3', { sku: 'B' }));

    await service.approveAllSuggested(shop, null);
    await expect(approve('1')).rejects.toThrow();
    expect(await work()).toBe('done');

    expect(await decisions()).toEqual({
      '1': 'linked A',
      '2': 'unclear several-in-shop',
      '3': 'unclear several-in-shop',
    });
    expect(await service.listAttention()).toEqual([]);
  });

  it('should keep variants apart only where an operator linked one to a product of its own', async () => {
    await product('p1', ['V1', 'V2']);
    await product('p2', ['G1', 'G2']);
    await check(
      inShop('1', { sku: 'V1' }),
      inShop('21', { sku: 'G1', externalParentProductId: '20' })
    );
    expect(await links.keepsVariantsSeparate(shop, 'p1')).toBe(false);

    await approve('1');
    await approve('21');

    expect(await links.keepsVariantsSeparate(shop, 'p1')).toBe(true);
    expect(await links.keepsVariantsSeparate(shop, 'p2')).toBe(false);
  });

  it('should continue after a page that failed without reading the first ones again', async () => {
    await product('p1', ['A']);
    listShopProducts
      .mockResolvedValueOnce({ items: [inShop('1', { sku: 'A' })], nextCursor: 'page-2' })
      .mockRejectedValueOnce(new Error('The shop is down'));
    await service.startCheck(shop, { resume: false });

    await expect(work()).rejects.toThrow('The shop is down');
    expect((await service.getOverview(shop)).check).toMatchObject({
      phase: 'reading',
      readCount: 1,
      failedAt: expect.any(Date) as Date,
    });

    listShopProducts.mockResolvedValueOnce({ items: [inShop('2')], nextCursor: null });
    await service.startCheck(shop, { resume: true });
    expect(await work()).toBe('done');

    expect(listShopProducts.mock.calls.map(([{ cursor }]) => cursor)).toEqual([
      null,
      'page-2',
      'page-2',
    ]);
    expect(await decisions()).toEqual({ '1': 'suggested A', '2': 'unmatched' });
  });

  it('should show links made before and forget products the shop no longer has', async () => {
    await product('p1', ['A']);
    await product('p2', ['B']);
    await check(inShop('1', { sku: 'A' }), inShop('gone'));
    await approve('1');
    await map('ShopProduct', '2', 'B');

    await check(inShop('1', { sku: 'A' }), inShop('2'));

    expect(await decisions()).toEqual({ '1': 'linked A', '2': 'linked B' });
    // Only an operator's link can be taken back here. The other one came from a publish.
    expect((await row('1')).link.approvedAt).toEqual(expect.any(Date));
    expect((await row('2')).link.approvedAt).toBeNull();
  });

  it('should refuse a second check while one runs, and end a job of a replaced one', async () => {
    listShopProducts.mockRejectedValueOnce(new Error('down'));
    await service.startCheck(shop, { resume: false });
    await expect(service.startCheck(shop, { resume: false })).rejects.toThrow();

    const replaced = await checkId();
    await expect(work()).rejects.toThrow('down');
    await service.startCheck(shop, { resume: false });

    expect(await runs.run({ connectionId: shop, checkId: replaced }, MINUTE)).toBe('replaced');
  });
});
