/**
 * WooCommerce Product Publisher Adapter — unit spec
 *
 * Covers `publishProduct` (create vs upsert body + status mapping), 4xx →
 * `ProductPublishRejectedException`, non-4xx propagation, and `provisionCategory`
 * (find-vs-create, hierarchical parent threading). HTTP client is mocked.
 * Since ADR-077 the command's price is gross, so `publishProduct` first reads
 * the store's price basis; the store is stubbed by path accordingly.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters/product-publisher/__tests__
 */
import { createHash } from 'node:crypto';

import {
  isShopVariantGroupPublisher,
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
  type PublishProductCommand,
} from '@openlinker/core/listings';
import type { Connection } from '@openlinker/core/identifier-mapping';

import { WooCommerceHttpResponseException } from '../../../http/woocommerce-http-response.exception';
import type { IWooCommerceHttpClient } from '../../../http/woocommerce-http-client.interface';
import type { WooCommerceTaxRate } from '../../product-master/woocommerce-product.types';
import { WooCommerceProductPublisherAdapter } from '../woocommerce-product-publisher.adapter';

const CONNECTION_ID = 'conn-wc-1';

function makeHttpClient(): jest.Mocked<IWooCommerceHttpClient> {
  return { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() };
}

interface StoreStub {
  calcTaxes?: 'yes' | 'no';
  pricesIncludeTax?: 'yes' | 'no';
  /** `woocommerce_default_country`; defaults to `'PL'`. */
  country?: string;
  classes?: string[];
  rates?: Record<string, WooCommerceTaxRate[]>;
  /**
   * Answers to the `_fields=tax_class,tax_status` read of an existing product
   * or variation, keyed by path; an exception is thrown for that read.
   */
  targets?: Record<
    string,
    | { tax_class?: string; tax_status?: string; meta_data?: Array<{ key: string; value: string }> }
    | WooCommerceHttpResponseException
  >;
}

/** A store that does not calculate taxes: every price is written as it is. */
const TAXES_OFF_STORE: StoreStub = { calcTaxes: 'no' };

/**
 * Routes the store's settings, tax table and target-product reads by path.
 * Any other read answers `undefined`, as an un-stubbed `jest.fn()` did before
 * the price-basis reads existed.
 */
function stubStore(http: jest.Mocked<IWooCommerceHttpClient>, store: StoreStub): void {
  http.get.mockImplementation(
    (path: string, params?: Record<string, string | number | boolean>) => {
      if (path === '/wp-json/wc/v3/settings/general') {
        return Promise.resolve([
          { id: 'woocommerce_calc_taxes', value: store.calcTaxes ?? 'yes' },
          { id: 'woocommerce_default_country', value: store.country ?? 'PL' },
        ]);
      }
      if (path === '/wp-json/wc/v3/settings/tax') {
        return Promise.resolve([
          { id: 'woocommerce_prices_include_tax', value: store.pricesIncludeTax ?? 'no' },
        ]);
      }
      if (path === '/wp-json/wc/v3/taxes/classes') {
        return Promise.resolve(
          ['standard', ...(store.classes ?? [])].map((slug) => ({ slug, name: slug })),
        );
      }
      if (path === '/wp-json/wc/v3/taxes') {
        return Promise.resolve(
          params?.page === 1 ? (store.rates?.[String(params?.class)] ?? []) : [],
        );
      }
      const target = store.targets?.[path];
      if (target instanceof WooCommerceHttpResponseException) return Promise.reject(target);
      if (target !== undefined) return Promise.resolve(target);
      return Promise.resolve(undefined);
    },
  );
}

const IMAGES_META_KEY = '_openlinker_images';
const META_FIELDS = { _fields: 'meta_data' };

function fingerprint(urls: string[]): string {
  return createHash('sha256').update(JSON.stringify(urls)).digest('hex');
}

/** The stored image fingerprint a target answers to the `_fields=meta_data` read. */
function withImages(urls: string[]): { meta_data: Array<{ key: string; value: string }> } {
  return { meta_data: [{ key: IMAGES_META_KEY, value: fingerprint(urls) }] };
}

const connection: Connection = {
  id: CONNECTION_ID,
  platformType: 'woocommerce',
  name: 'Test WC',
  status: 'active',
  config: { siteUrl: 'https://shop.example' } as Record<string, unknown>,
  credentialsRef: 'cred-1',
  adapterKey: 'woocommerce.restapi.v3',
  enabledCapabilities: ['ProductPublisher', 'CategoryProvisioner'],
  createdAt: new Date(),
  updatedAt: new Date(),
} as unknown as Connection;

function baseCommand(overrides: Partial<PublishProductCommand> = {}): PublishProductCommand {
  return {
    internalVariantId: 'ol_variant_aaaa',
    connectionId: CONNECTION_ID,
    destinationCategoryIds: ['12'],
    price: { amount: 19.99, currency: 'PLN' },
    stock: 7,
    status: 'published',
    content: { title: 'Widget', description: 'A widget', imageUrls: ['http://img/1.png'] },
    parameters: [{ id: 'Color', values: ['Red'], section: 'product' }],
    ...overrides,
  };
}

describe('WooCommerceProductPublisherAdapter', () => {
  let http: jest.Mocked<IWooCommerceHttpClient>;
  let adapter: WooCommerceProductPublisherAdapter;

  beforeEach(() => {
    http = makeHttpClient();
    stubStore(http, TAXES_OFF_STORE);
    adapter = new WooCommerceProductPublisherAdapter(http, connection);
  });

  describe('publishProduct', () => {
    it('should POST a new simple product and map the response', async () => {
      http.post.mockResolvedValue({ id: 100, status: 'publish' });

      const result = await adapter.publishProduct(baseCommand());

      expect(http.post).toHaveBeenCalledTimes(1);
      const [path, body] = http.post.mock.calls[0];
      expect(path).toBe('/wp-json/wc/v3/products');
      expect(body).toMatchObject({
        type: 'simple',
        status: 'publish',
        regular_price: '19.99',
        manage_stock: true,
        stock_quantity: 7,
        name: 'Widget',
        description: 'A widget',
        images: [{ src: 'http://img/1.png' }],
        categories: [{ id: 12 }],
        attributes: [{ name: 'Color', options: ['Red'], visible: true }],
      });
      // baseCommand carries no sku ⇒ the key must be absent. `toMatchObject`
      // above ignores missing keys, so this negative assertion is what guards
      // against the field being silently dropped again (#1485).
      expect(body).not.toHaveProperty('sku');
      expect(result).toEqual({ externalProductId: '100', status: 'published' });
    });

    it('should write the SKU to the body when the command carries one (create + upsert)', async () => {
      http.post.mockResolvedValue({ id: 5, status: 'publish' });
      http.put.mockResolvedValue({ id: 5, status: 'publish' });

      await adapter.publishProduct(baseCommand({ sku: 'SKU-1' }));
      expect(http.post.mock.calls[0][1]).toMatchObject({ sku: 'SKU-1' });

      await adapter.publishProduct(baseCommand({ sku: 'SKU-1', externalProductId: '5' }));
      expect(http.put.mock.calls[0][1]).toMatchObject({ sku: 'SKU-1' });
    });

    it('should omit the SKU key when the command has none', async () => {
      http.post.mockResolvedValue({ id: 6, status: 'publish' });

      await adapter.publishProduct(baseCommand());

      expect(http.post.mock.calls[0][1]).not.toHaveProperty('sku');
    });

    it('should PUT to the product id on upsert (externalProductId present)', async () => {
      http.put.mockResolvedValue({ id: 100, status: 'draft' });

      const result = await adapter.publishProduct(
        baseCommand({ externalProductId: '100', status: 'draft' }),
      );

      expect(http.post).not.toHaveBeenCalled();
      expect(http.put).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/100',
        expect.objectContaining({ status: 'draft' }),
      );
      expect(result).toEqual({ externalProductId: '100', status: 'draft' });
    });

    it('should let explicit fields win over platformParams', async () => {
      http.post.mockResolvedValue({ id: 1, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({ platformParams: { status: 'private', tax_class: 'reduced-rate' } }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.status).toBe('publish'); // explicit beats platformParams
      expect(body.tax_class).toBe('reduced-rate'); // un-modeled knob passes through
    });

    it('should map barcode, weight, short_description and tags when present', async () => {
      http.post.mockResolvedValue({ id: 20, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          barcode: '5901234123457',
          weight: 1.25,
          content: {
            title: 'Widget',
            shortDescription: 'Short blurb',
            tags: ['sale', 'new'],
          },
        }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body).toMatchObject({
        global_unique_id: '5901234123457',
        weight: '1.25',
        short_description: 'Short blurb',
        tags: [{ name: 'sale' }, { name: 'new' }],
      });
    });

    it('should map the commerce block (sale price + schedule, dimensions, tax)', async () => {
      http.post.mockResolvedValue({ id: 21, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          commerce: {
            salePrice: { amount: 14.5, currency: 'PLN' },
            saleStartsAt: '2026-08-01T00:00:00Z',
            saleEndsAt: '2026-08-31T23:59:59Z',
            dimensions: { length: 10, width: 5, height: 2 },
            taxClass: 'reduced-rate',
            taxStatus: 'taxable',
          },
        }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body).toMatchObject({
        sale_price: '14.5',
        // UTC input is written to the `_gmt` fields, not the site-local ones.
        date_on_sale_from_gmt: '2026-08-01T00:00:00Z',
        date_on_sale_to_gmt: '2026-08-31T23:59:59Z',
        dimensions: { length: '10', width: '5', height: '2' },
        tax_class: 'reduced-rate',
        tax_status: 'taxable',
      });
      expect(body).not.toHaveProperty('date_on_sale_from');
      expect(body).not.toHaveProperty('date_on_sale_to');
    });

    it('should omit an empty tags array so upsert does not clear existing WC tags', async () => {
      http.put.mockResolvedValue({ id: 30, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({ externalProductId: '30', content: { title: 'Widget', tags: [] } }),
      );

      expect(http.put.mock.calls[0][1]).not.toHaveProperty('tags');
    });

    it('should omit new fields when the command does not carry them', async () => {
      http.post.mockResolvedValue({ id: 22, status: 'publish' });

      await adapter.publishProduct(baseCommand());

      const body = http.post.mock.calls[0][1];
      expect(body).not.toHaveProperty('global_unique_id');
      expect(body).not.toHaveProperty('weight');
      expect(body).not.toHaveProperty('short_description');
      expect(body).not.toHaveProperty('tags');
      expect(body).not.toHaveProperty('sale_price');
      expect(body).not.toHaveProperty('dimensions');
      expect(body).not.toHaveProperty('tax_class');
      expect(body).not.toHaveProperty('tax_status');
      // No SEO meta; the only row is the image fingerprint stamped beside the written images.
      expect(body).toHaveProperty('meta_data', [{ key: IMAGES_META_KEY, value: expect.any(String) }]);
    });

    it('should map SEO title/description to Yoast + RankMath meta_data (#1833)', async () => {
      http.post.mockResolvedValue({ id: 23, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          content: {
            title: 'Widget',
            seo: { title: 'SEO Title', description: 'SEO Desc', slug: 'widget' },
          },
        }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      // Slug is per-item (base slug + slugified variant/sku discriminator, #1846 fix 4).
      expect(body.slug).toBe('widget-ol-variant-aaaa');
      expect(body.meta_data).toEqual([
        { key: '_yoast_wpseo_title', value: 'SEO Title' },
        { key: 'rank_math_title', value: 'SEO Title' },
        { key: '_yoast_wpseo_metadesc', value: 'SEO Desc' },
        { key: 'rank_math_description', value: 'SEO Desc' },
      ]);
    });

    it('should not emit meta_data when only the SEO slug is supplied', async () => {
      http.post.mockResolvedValue({ id: 24, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({ content: { title: 'Widget', seo: { slug: 'widget' } } }),
      );

      const body = http.post.mock.calls[0][1];
      expect(body).not.toHaveProperty('meta_data');
    });

    it('should map a 4xx rejection to ProductPublishRejectedException', async () => {
      http.post.mockRejectedValue(
        new WooCommerceHttpResponseException(400, 'Invalid price', 'product_invalid_price'),
      );

      await expect(adapter.publishProduct(baseCommand())).rejects.toMatchObject({
        name: 'ProductPublishRejectedException',
        statusCode: 400,
        errors: [{ code: 'product_invalid_price', message: 'Invalid price' }],
      });
    });

    it("should report the shop's own words when it gave any", async () => {
      http.post.mockRejectedValue(
        new WooCommerceHttpResponseException(
          400,
          'WooCommerce returned HTTP 400: https://shop.example/wp-json/wc/v3/products',
          'woocommerce_product_image_upload_error',
          'Error getting remote image https://cdn.example/a.jpg.',
        ),
      );

      await expect(adapter.publishProduct(baseCommand())).rejects.toMatchObject({
        errors: [
          {
            code: 'woocommerce_product_image_upload_error',
            message: 'Error getting remote image https://cdn.example/a.jpg.',
          },
        ],
      });
    });

    it('should propagate a 5xx (not a terminal rejection)', async () => {
      const err = new WooCommerceHttpResponseException(503, 'Service unavailable');
      http.post.mockRejectedValue(err);

      await expect(adapter.publishProduct(baseCommand())).rejects.toBe(err);
      await expect(adapter.publishProduct(baseCommand())).rejects.not.toBeInstanceOf(
        ProductPublishRejectedException,
      );
    });

    it('should propagate a 429 as transient (not a terminal rejection) so the job retries (#1846 fix 6)', async () => {
      const err = new WooCommerceHttpResponseException(429, 'Too many requests');
      http.post.mockRejectedValue(err);

      await expect(adapter.publishProduct(baseCommand())).rejects.toBe(err);
      await expect(adapter.publishProduct(baseCommand())).rejects.not.toBeInstanceOf(
        ProductPublishRejectedException,
      );
    });

    it('should map an upsert 404 to ProductPublishTargetNotFoundException (stale mapping, #1846 fix 1)', async () => {
      http.put.mockRejectedValue(
        new WooCommerceHttpResponseException(404, 'Not found', 'woocommerce_rest_product_invalid_id'),
      );

      await expect(
        adapter.publishProduct(baseCommand({ externalProductId: '100' })),
      ).rejects.toMatchObject({
        name: 'ProductPublishTargetNotFoundException',
        externalProductId: '100',
      });
    });

    it('should keep a create 404 as a terminal rejection', async () => {
      http.post.mockRejectedValue(new WooCommerceHttpResponseException(404, 'Not found'));

      await expect(adapter.publishProduct(baseCommand())).rejects.toBeInstanceOf(
        ProductPublishRejectedException,
      );
    });

    it('should drop a dictionary-only param (valuesIds, no values) instead of writing an empty attribute (#1846 fix 2)', async () => {
      http.post.mockResolvedValue({ id: 40, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          parameters: [
            { id: 'Color', values: ['Red'], section: 'product' },
            { id: 'Brand', valuesIds: ['555'], section: 'product' },
            { id: 'Empty', values: [], section: 'product' },
          ],
        }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      // Only the free-text param survives; dictionary-only + empty are dropped.
      expect(body.attributes).toEqual([{ name: 'Color', options: ['Red'], visible: true }]);
    });

    it('should send the attributes of a product without a category (#4772)', async () => {
      http.post.mockResolvedValue({ id: 42, status: 'publish' });

      await adapter.publishProduct(baseCommand({ destinationCategoryIds: [] }));

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.categories).toBeUndefined();
      expect(body.attributes).toEqual([{ name: 'Color', options: ['Red'], visible: true }]);
    });

    it('should omit the attributes key entirely when no param has free-text values (#1846 fix 2)', async () => {
      http.post.mockResolvedValue({ id: 41, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({ parameters: [{ id: 'Brand', valuesIds: ['555'], section: 'product' }] }),
      );

      expect(http.post.mock.calls[0][1]).not.toHaveProperty('attributes');
    });

    it('should link a global attribute (numeric id + valuesIds) by id with term names as options (#1835)', async () => {
      http.post.mockResolvedValue({ id: 45, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          parameters: [
            { id: '6', values: ['Red', 'Blue'], valuesIds: ['31', '32'], section: 'product' },
          ],
        }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      // Global attribute: emitted with the numeric attribute id + term names,
      // never a custom `name`.
      expect(body.attributes).toEqual([{ id: 6, options: ['Red', 'Blue'], visible: true }]);
    });

    it('should mix a global-attribute link and a free-text custom attribute (#1835)', async () => {
      http.post.mockResolvedValue({ id: 46, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          parameters: [
            { id: '6', values: ['Red'], valuesIds: ['31'], section: 'product' },
            { id: 'Material', values: ['Cotton'], section: 'product' },
          ],
        }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.attributes).toEqual([
        { id: 6, options: ['Red'], visible: true },
        { name: 'Material', options: ['Cotton'], visible: true },
      ]);
    });

    it('should drop a global-attribute param with term ids but no chosen term names (#1835)', async () => {
      http.post.mockResolvedValue({ id: 47, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({ parameters: [{ id: '6', valuesIds: ['31'], section: 'product' }] }),
      );

      expect(http.post.mock.calls[0][1]).not.toHaveProperty('attributes');
    });

    it('should treat a valuesIds param with a non-numeric id as a custom attribute fallback (#1835)', async () => {
      http.post.mockResolvedValue({ id: 48, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          parameters: [{ id: 'Brand', values: ['Acme'], valuesIds: ['555'], section: 'product' }],
        }),
      );

      const body = http.post.mock.calls[0][1] as Record<string, unknown>;
      // Non-numeric id ⇒ not a WC global attribute; falls back to custom name.
      expect(body.attributes).toEqual([{ name: 'Brand', options: ['Acme'], visible: true }]);
    });

    it('should build a per-item slug from the stable internal variant id, ignoring SKU (#1846 fix 4)', async () => {
      http.post.mockResolvedValue({ id: 42, status: 'publish' });

      // A SKU is present but must NOT drive the slug: the SKU can change over an
      // item's life, which would drift the WC permalink on a later upsert.
      await adapter.publishProduct(
        baseCommand({
          internalVariantId: 'ol_variant_xyz',
          sku: 'ABC-123',
          content: { title: 'Widget', seo: { slug: 'widget' } },
        }),
      );

      expect(http.post.mock.calls[0][1]).toMatchObject({ slug: 'widget-ol-variant-xyz' });
    });

    it('should keep the slug stable across upsert even if the SKU changes (#1846 fix 4)', async () => {
      http.post.mockResolvedValue({ id: 43, status: 'publish' });
      http.put.mockResolvedValue({ id: 43, status: 'publish' });

      // First publish without a SKU.
      await adapter.publishProduct(
        baseCommand({
          internalVariantId: 'ol_variant_stable',
          content: { title: 'Widget', seo: { slug: 'widget' } },
        }),
      );
      // Later upsert after the variant gained a SKU — slug must not drift.
      await adapter.publishProduct(
        baseCommand({
          internalVariantId: 'ol_variant_stable',
          sku: 'NEW-SKU',
          externalProductId: '43',
          content: { title: 'Widget', seo: { slug: 'widget' } },
        }),
      );

      expect(http.post.mock.calls[0][1]).toMatchObject({ slug: 'widget-ol-variant-stable' });
      expect(http.put.mock.calls[0][1]).toMatchObject({ slug: 'widget-ol-variant-stable' });
    });

    it('should build distinct per-item slugs for sibling variants sharing a base slug (#1846 fix 4)', async () => {
      http.post.mockResolvedValue({ id: 44, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          internalVariantId: 'ol_variant_1',
          content: { title: 'Widget', seo: { slug: 'widget' } },
        }),
      );
      await adapter.publishProduct(
        baseCommand({
          internalVariantId: 'ol_variant_2',
          content: { title: 'Widget', seo: { slug: 'widget' } },
        }),
      );

      expect(http.post.mock.calls[0][1]).toMatchObject({ slug: 'widget-ol-variant-1' });
      expect(http.post.mock.calls[1][1]).toMatchObject({ slug: 'widget-ol-variant-2' });
    });

    describe('images on upsert (sent only when the list changed, #1846 fix 7)', () => {
      const PATH = '/wp-json/wc/v3/products/44';
      const upsert = (imageUrls: string[]): PublishProductCommand =>
        baseCommand({ externalProductId: '44', content: { title: 'Widget', imageUrls } });

      beforeEach(() => {
        http.put.mockResolvedValue({ id: 44, status: 'publish' });
      });

      it('should send images and stamp their fingerprint on create', async () => {
        http.post.mockResolvedValue({ id: 44, status: 'publish' });

        await adapter.publishProduct(
          baseCommand({ content: { title: 'Widget', imageUrls: ['http://img/1.png'] } }),
        );

        expect(http.post.mock.calls[0][1]).toMatchObject({
          images: [{ src: 'http://img/1.png' }],
          meta_data: [{ key: IMAGES_META_KEY, value: fingerprint(['http://img/1.png']) }],
        });
        expect(http.get).not.toHaveBeenCalledWith(expect.anything(), META_FIELDS);
      });

      it('should omit images when the stored fingerprint matches the list', async () => {
        stubStore(http, { ...TAXES_OFF_STORE, targets: { [PATH]: withImages(['http://img/1.png']) } });

        await adapter.publishProduct(upsert(['http://img/1.png']));

        expect(http.get).toHaveBeenCalledWith(PATH, META_FIELDS);
        const body = http.put.mock.calls[0][1];
        expect(body).not.toHaveProperty('images');
        expect(body).not.toHaveProperty('meta_data');
      });

      it('should send the new images and fingerprint when the list changed', async () => {
        stubStore(http, { ...TAXES_OFF_STORE, targets: { [PATH]: withImages(['http://img/1.png']) } });

        await adapter.publishProduct(upsert(['http://img/2.png', 'http://img/1.png']));

        expect(http.put.mock.calls[0][1]).toMatchObject({
          images: [{ src: 'http://img/2.png' }, { src: 'http://img/1.png' }],
          meta_data: [
            { key: IMAGES_META_KEY, value: fingerprint(['http://img/2.png', 'http://img/1.png']) },
          ],
        });
      });

      it('should send the images once when the product carries no fingerprint yet', async () => {
        stubStore(http, {
          ...TAXES_OFF_STORE,
          targets: { [PATH]: { meta_data: [{ key: 'other', value: 'x' }] } },
        });

        await adapter.publishProduct(upsert(['http://img/1.png']));

        expect(http.put.mock.calls[0][1]).toMatchObject({
          images: [{ src: 'http://img/1.png' }],
          meta_data: [{ key: IMAGES_META_KEY, value: fingerprint(['http://img/1.png']) }],
        });
      });

      it('should never send an empty list on upsert, so the gallery is not cleared', async () => {
        await adapter.publishProduct(upsert([]));

        expect(http.get).not.toHaveBeenCalledWith(PATH, META_FIELDS);
        expect(http.put.mock.calls[0][1]).not.toHaveProperty('images');
      });

      it('should map a 404 on the fingerprint read to ProductPublishTargetNotFoundException', async () => {
        stubStore(http, {
          ...TAXES_OFF_STORE,
          targets: {
            [PATH]: new WooCommerceHttpResponseException(404, 'Not found', 'woocommerce_rest_product_invalid_id'),
          },
        });

        await expect(adapter.publishProduct(upsert(['http://img/1.png']))).rejects.toBeInstanceOf(
          ProductPublishTargetNotFoundException,
        );
        expect(http.put).not.toHaveBeenCalled();
      });
    });
  });

  describe('publishProduct — grouped multi-variant (#1836)', () => {
    const variantGroup = {
      groupId: 'prod-1',
      attributes: [{ name: 'Color', value: 'Red' }],
      groupAttributeValues: { Color: ['Red', 'Blue'] },
    };

    it('should declare that it publishes the variants of a product as one group', () => {
      expect(isShopVariantGroupPublisher(adapter) && adapter.publishesVariantGroups()).toBe(true);
    });

    it('should create the parent variable product then create the variation, returning both ids', async () => {
      http.post
        .mockResolvedValueOnce({ id: 500 }) // parent create
        .mockResolvedValueOnce({ id: 501 }); // variation create

      const result = await adapter.publishProduct(
        baseCommand({ variantGroup: { ...variantGroup, externalParentProductId: null } }),
      );

      expect(http.post).toHaveBeenNthCalledWith(
        1,
        '/wp-json/wc/v3/products',
        expect.objectContaining({
          type: 'variable',
          status: 'publish',
          name: 'Widget',
          attributes: expect.arrayContaining([
            { name: 'Color', options: ['Red', 'Blue'], visible: true, variation: true },
          ]),
        }),
      );
      // Parent body carries no per-variant fields.
      expect(http.post.mock.calls[0][1]).not.toHaveProperty('regular_price');
      expect(http.post.mock.calls[0][1]).not.toHaveProperty('sku');
      expect(http.post.mock.calls[0][1]).not.toHaveProperty('stock_quantity');

      expect(http.post).toHaveBeenNthCalledWith(
        2,
        '/wp-json/wc/v3/products/500/variations',
        expect.objectContaining({
          status: 'publish',
          regular_price: '19.99',
          manage_stock: true,
          stock_quantity: 7,
          attributes: [{ name: 'Color', option: 'Red' }],
        }),
      );
      expect(result).toEqual({
        externalProductId: '501',
        status: 'published',
        externalParentProductId: '500',
      });
    });

    it('should give the variation its own image while the parent keeps the whole gallery', async () => {
      http.post.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({
          variantGroup: {
            ...variantGroup,
            externalParentProductId: null,
            imageUrls: ['http://img/red.png'],
          },
        }),
      );

      expect(http.post.mock.calls[0][1]).toMatchObject({ images: [{ src: 'http://img/1.png' }] });
      expect(http.post.mock.calls[1][1]).toMatchObject({ image: { src: 'http://img/red.png' } });
    });

    it('should fall back to the first content image when the variation names none', async () => {
      http.post.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({ variantGroup: { ...variantGroup, externalParentProductId: null } }),
      );

      expect(http.post.mock.calls[1][1]).toMatchObject({ image: { src: 'http://img/1.png' } });
    });

    it('should PUT the existing parent then POST a new variation when only the parent already exists', async () => {
      http.put.mockResolvedValue({ id: 500 });
      http.post.mockResolvedValue({ id: 502 });

      const result = await adapter.publishProduct(
        baseCommand({ variantGroup: { ...variantGroup, externalParentProductId: '500' } }),
      );

      expect(http.put).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/500',
        expect.objectContaining({ type: 'variable' }),
      );
      expect(http.post).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/500/variations',
        expect.objectContaining({ regular_price: '19.99' }),
      );
      expect(result).toEqual({
        externalProductId: '502',
        status: 'published',
        externalParentProductId: '500',
      });
    });

    it('should PUT both the parent and the existing variation on a steady-state re-publish', async () => {
      http.put.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      const result = await adapter.publishProduct(
        baseCommand({
          externalProductId: '501',
          variantGroup: { ...variantGroup, externalParentProductId: '500' },
        }),
      );

      expect(http.put).toHaveBeenNthCalledWith(
        1,
        '/wp-json/wc/v3/products/500',
        expect.objectContaining({ type: 'variable' }),
      );
      expect(http.put).toHaveBeenNthCalledWith(
        2,
        '/wp-json/wc/v3/products/500/variations/501',
        expect.objectContaining({ regular_price: '19.99' }),
      );
      expect(http.post).not.toHaveBeenCalled();
      expect(result).toEqual({
        externalProductId: '501',
        status: 'published',
        externalParentProductId: '500',
      });
    });

    describe('variation image on upsert (sent only when changed)', () => {
      const VARIATION_PATH = '/wp-json/wc/v3/products/500/variations/501';
      const republish = (imageUrls: string[]): PublishProductCommand =>
        baseCommand({
          externalProductId: '501',
          variantGroup: { ...variantGroup, externalParentProductId: '500', imageUrls },
        });

      beforeEach(() => {
        http.put.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });
      });

      it('should omit the variation image when its fingerprint matches', async () => {
        stubStore(http, {
          ...TAXES_OFF_STORE,
          targets: { [VARIATION_PATH]: withImages(['http://img/red.png']) },
        });

        await adapter.publishProduct(republish(['http://img/red.png']));

        expect(http.get).toHaveBeenCalledWith(VARIATION_PATH, META_FIELDS);
        const body = http.put.mock.calls[1][1];
        expect(body).not.toHaveProperty('image');
        expect(body).not.toHaveProperty('meta_data');
      });

      it('should send the new variation image and fingerprint when it changed', async () => {
        stubStore(http, {
          ...TAXES_OFF_STORE,
          targets: { [VARIATION_PATH]: withImages(['http://img/red.png']) },
        });

        await adapter.publishProduct(republish(['http://img/red-v2.png']));

        expect(http.put.mock.calls[1][1]).toMatchObject({
          image: { src: 'http://img/red-v2.png' },
          meta_data: [{ key: IMAGES_META_KEY, value: fingerprint(['http://img/red-v2.png']) }],
        });
      });

      it('should send the variation image once when it carries no fingerprint yet', async () => {
        stubStore(http, { ...TAXES_OFF_STORE, targets: { [VARIATION_PATH]: { meta_data: [] } } });

        await adapter.publishProduct(republish(['http://img/red.png']));

        expect(http.put.mock.calls[1][1]).toMatchObject({
          image: { src: 'http://img/red.png' },
          meta_data: [{ key: IMAGES_META_KEY, value: fingerprint(['http://img/red.png']) }],
        });
      });

      it('should omit the parent gallery when the parent fingerprint matches', async () => {
        stubStore(http, {
          ...TAXES_OFF_STORE,
          targets: { '/wp-json/wc/v3/products/500': withImages(['http://img/1.png']) },
        });

        await adapter.publishProduct(republish(['http://img/red.png']));

        expect(http.put.mock.calls[0][1]).not.toHaveProperty('images');
      });
    });

    it('should build the parent slug from the group id (stable across siblings) rather than the variant id', async () => {
      http.post.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({
          internalVariantId: 'ol_variant_a',
          content: { title: 'Widget', seo: { slug: 'widget' } },
          variantGroup: { ...variantGroup, externalParentProductId: null },
        }),
      );

      expect(http.post.mock.calls[0][1]).toMatchObject({ slug: 'widget-prod-1' });
    });

    it('should map a variation-upsert 404 to ProductPublishTargetNotFoundException (stale variation mapping)', async () => {
      http.put
        .mockResolvedValueOnce({ id: 500 }) // parent upsert succeeds
        .mockRejectedValueOnce(
          new WooCommerceHttpResponseException(404, 'Not found', 'woocommerce_rest_product_invalid_id'),
        );

      await expect(
        adapter.publishProduct(
          baseCommand({
            externalProductId: '999',
            variantGroup: { ...variantGroup, externalParentProductId: '500' },
          }),
        ),
      ).rejects.toMatchObject({
        name: 'ProductPublishTargetNotFoundException',
        externalProductId: '999',
      });
    });

    it('should map a parent-upsert 404 to ProductPublishTargetNotFoundException carrying the PARENT id', async () => {
      http.put.mockRejectedValueOnce(
        new WooCommerceHttpResponseException(404, 'Not found', 'woocommerce_rest_product_invalid_id'),
      );

      await expect(
        adapter.publishProduct(
          baseCommand({ variantGroup: { ...variantGroup, externalParentProductId: '404-gone' } }),
        ),
      ).rejects.toMatchObject({
        name: 'ProductPublishTargetNotFoundException',
        externalProductId: '404-gone',
      });
      // Never reached the variation call — the parent upsert failed first.
      expect(http.post).not.toHaveBeenCalled();
    });

    it('should omit sale_price/date_on_sale fields from the parent body while the variation body still carries them (whole-epic review finding #3)', async () => {
      http.post.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({
          variantGroup: { ...variantGroup, externalParentProductId: null },
          commerce: {
            salePrice: { amount: 9.99, currency: 'PLN' },
            saleStartsAt: '2026-01-01T00:00:00Z',
            saleEndsAt: '2026-02-01T00:00:00Z',
            taxClass: 'reduced-rate',
          },
        }),
      );

      const parentBody = http.post.mock.calls[0][1] as Record<string, unknown>;
      expect(parentBody).not.toHaveProperty('sale_price');
      expect(parentBody).not.toHaveProperty('date_on_sale_from_gmt');
      expect(parentBody).not.toHaveProperty('date_on_sale_to_gmt');
      // Non-price commerce fields still apply to the parent.
      expect(parentBody).toMatchObject({ tax_class: 'reduced-rate' });

      const variationBody = http.post.mock.calls[1][1] as Record<string, unknown>;
      expect(variationBody).toMatchObject({
        sale_price: '9.99',
        date_on_sale_from_gmt: '2026-01-01T00:00:00Z',
        date_on_sale_to_gmt: '2026-02-01T00:00:00Z',
        tax_class: 'reduced-rate',
      });
    });
  });

  // ADR-077: `cmd.price` is GROSS. A store that taxes and enters prices without
  // tax gets the net figure its own tax computation turns back into that gross.
  describe('publishProduct with keepShopState (#4710)', () => {
    const SHOP_OWNED = ['status', 'manage_stock', 'stock_quantity'];
    const group = {
      groupId: 'ol_product_1',
      attributes: [{ name: 'Color', value: 'Red' }],
      groupAttributeValues: { Color: ['Red', 'Blue'] },
    };
    const keep = (overrides: Partial<PublishProductCommand> = {}): PublishProductCommand =>
      baseCommand({ keepShopState: true, ...overrides });

    it('should write the stock and the status of a product it creates', async () => {
      http.post.mockResolvedValue({ id: 10, status: 'publish' });

      await adapter.publishProduct(keep());

      expect(http.post.mock.calls[0][1]).toMatchObject({ status: 'publish', manage_stock: true, stock_quantity: 7 });
    });

    it('should leave both alone on a product that exists, and report the state the shop has', async () => {
      http.put.mockResolvedValue({ id: 10, status: 'draft' });

      const result = await adapter.publishProduct(keep({ externalProductId: '10' }));

      const body = http.put.mock.calls[0][1] as Record<string, unknown>;
      expect(SHOP_OWNED.filter((key) => key in body)).toEqual([]);
      expect(body).toMatchObject({ name: 'Widget', regular_price: '19.99' });
      expect(result.status).toBe('draft');
    });

    it('should give a new variation its stock and leave its existing parent visible or hidden', async () => {
      http.put.mockResolvedValue({ id: 500, status: 'draft' });
      http.post.mockResolvedValue({ id: 501, status: 'publish' });

      await adapter.publishProduct(keep({ variantGroup: { ...group, externalParentProductId: '500' } }));

      expect(http.put.mock.calls[0][1]).not.toHaveProperty('status');
      expect(http.post.mock.calls[0][1]).toMatchObject({ status: 'publish', stock_quantity: 7 });
    });

    it('should leave the stock and the status of an existing variation alone', async () => {
      http.put.mockResolvedValue({ id: 501, status: 'publish' });

      await adapter.publishProduct(
        keep({ externalProductId: '501', variantGroup: { ...group, externalParentProductId: '500' } }),
      );

      for (const [, body] of http.put.mock.calls) {
        expect(SHOP_OWNED.filter((key) => key in (body as Record<string, unknown>))).toEqual([]);
      }
    });
  });

  describe('publishProduct — price basis (ADR-077)', () => {
    const POLISH_RATES: Record<string, WooCommerceTaxRate[]> = {
      standard: [{ country: 'PL', rate: '23.0000' }],
      'reduced-rate': [{ country: 'PL', rate: '8.0000' }],
    };
    /** Taxes on, prices entered WITHOUT tax, standard 23% and reduced 8% for PL. */
    const TAX_EXCLUSIVE_STORE: StoreStub = {
      calcTaxes: 'yes',
      pricesIncludeTax: 'no',
      classes: ['reduced-rate'],
      rates: POLISH_RATES,
    };
    const TARGET_FIELDS = { _fields: 'tax_class,tax_status' };
    // 19.99 gross is 16.252033 net at 23% and 18.509259 net at 8% (6 dp).
    const NET_AT_STANDARD = '16.252033';
    const NET_AT_REDUCED = '18.509259';

    const variantGroup = {
      groupId: 'prod-1',
      attributes: [{ name: 'Color', value: 'Red' }],
      groupAttributeValues: { Color: ['Red', 'Blue'] },
    };

    function postedBody(index = 0): Record<string, unknown> {
      return http.post.mock.calls[index][1] as Record<string, unknown>;
    }

    function putBody(index = 0): Record<string, unknown> {
      return http.put.mock.calls[index][1] as Record<string, unknown>;
    }

    it.each<[string, StoreStub]>([
      ['the store enters prices with tax', { ...TAX_EXCLUSIVE_STORE, pricesIncludeTax: 'yes' }],
      ['the store does not calculate taxes', TAXES_OFF_STORE],
    ])('should write the gross price and sale price as they are when %s', async (_label, store) => {
      stubStore(http, store);
      http.post.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({ commerce: { salePrice: { amount: 14.5, currency: 'PLN' } } }),
      );

      expect(postedBody()).toMatchObject({ regular_price: '19.99', sale_price: '14.5' });
      expect(http.get).not.toHaveBeenCalledWith('/wp-json/wc/v3/taxes/classes');
    });

    it('should write net prices at the standard rate for the store country when the store enters prices without tax and the command names no class', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);
      http.post.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(
        // 12.30 gross is exactly 10 net at 23%.
        baseCommand({ commerce: { salePrice: { amount: 12.3, currency: 'PLN' } } }),
      );

      expect(postedBody()).toMatchObject({ regular_price: NET_AT_STANDARD, sale_price: '10' });
      // A create has no existing product to read a class from.
      expect(http.get).not.toHaveBeenCalledWith(
        expect.stringMatching(/^\/wp-json\/wc\/v3\/products/),
        expect.anything(),
      );
    });

    it('should write a net price at the rate of the class the command names', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);
      http.post.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(baseCommand({ commerce: { taxClass: 'reduced-rate' } }));

      expect(postedBody()).toMatchObject({
        regular_price: NET_AT_REDUCED,
        tax_class: 'reduced-rate',
      });
    });

    it('should use the platformParams tax class when the commerce block names none', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);
      http.post.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(baseCommand({ platformParams: { tax_class: 'reduced-rate' } }));

      expect(postedBody()).toMatchObject({ regular_price: NET_AT_REDUCED });
    });

    it('should prefer the commerce tax class over the platformParams one when both are set', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);
      http.post.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          commerce: { taxClass: '' },
          platformParams: { tax_class: 'reduced-rate' },
        }),
      );

      expect(postedBody()).toMatchObject({ regular_price: NET_AT_STANDARD });
    });

    it('should write the gross price as it is when the command says the product is not taxed', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);
      http.post.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(baseCommand({ commerce: { taxStatus: 'none' } }));

      expect(postedBody()).toMatchObject({ regular_price: '19.99' });
      expect(http.get).not.toHaveBeenCalledWith('/wp-json/wc/v3/taxes/classes');
    });

    it('should read the existing product tax class on upsert when the command names none', async () => {
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: {
          '/wp-json/wc/v3/products/100': { tax_class: 'reduced-rate', tax_status: 'taxable' },
        },
      });
      http.put.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(baseCommand({ externalProductId: '100' }));

      expect(http.get).toHaveBeenCalledWith('/wp-json/wc/v3/products/100', TARGET_FIELDS);
      expect(putBody()).toMatchObject({ regular_price: NET_AT_REDUCED });
    });

    it('should write the gross price as it is on upsert when the existing product is not taxed', async () => {
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: { '/wp-json/wc/v3/products/100': { tax_class: '', tax_status: 'none' } },
      });
      http.put.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(baseCommand({ externalProductId: '100' }));

      expect(putBody()).toMatchObject({ regular_price: '19.99' });
    });

    it('should not read the existing product on upsert when the command names both class and status', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);
      http.put.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({
          externalProductId: '100',
          commerce: { taxClass: 'reduced-rate', taxStatus: 'taxable' },
        }),
      );

      expect(http.get).not.toHaveBeenCalledWith('/wp-json/wc/v3/products/100', TARGET_FIELDS);
      expect(putBody()).toMatchObject({ regular_price: NET_AT_REDUCED });
    });

    it('should keep the command class and take only the status from the existing product when the command names only the class', async () => {
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: { '/wp-json/wc/v3/products/100': { tax_class: '', tax_status: 'taxable' } },
      });
      http.put.mockResolvedValue({ id: 100, status: 'publish' });

      await adapter.publishProduct(
        baseCommand({ externalProductId: '100', commerce: { taxClass: 'reduced-rate' } }),
      );

      expect(http.get).toHaveBeenCalledWith('/wp-json/wc/v3/products/100', TARGET_FIELDS);
      expect(putBody()).toMatchObject({ regular_price: NET_AT_REDUCED });
    });

    it('should write a net price on a new grouped variation and none on the parent', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);
      http.post.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({ variantGroup: { ...variantGroup, externalParentProductId: null } }),
      );

      expect(postedBody(0)).not.toHaveProperty('regular_price');
      expect(postedBody(1)).toMatchObject({ regular_price: NET_AT_STANDARD });
    });

    it("should resolve an existing variation's parent class through its parent on upsert", async () => {
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: {
          '/wp-json/wc/v3/products/500/variations/501': { tax_class: 'parent' },
          '/wp-json/wc/v3/products/500': { tax_class: 'reduced-rate', tax_status: 'taxable' },
        },
      });
      http.put.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({
          externalProductId: '501',
          variantGroup: { ...variantGroup, externalParentProductId: '500' },
        }),
      );

      expect(http.get).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/500/variations/501',
        TARGET_FIELDS,
      );
      expect(http.get).toHaveBeenCalledWith('/wp-json/wc/v3/products/500', TARGET_FIELDS);
      expect(http.put).toHaveBeenNthCalledWith(
        2,
        '/wp-json/wc/v3/products/500/variations/501',
        expect.objectContaining({ regular_price: NET_AT_REDUCED }),
      );
    });

    it("should take an existing variation's tax status from its parent when the variation states none", async () => {
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: {
          '/wp-json/wc/v3/products/500/variations/501': { tax_class: 'parent' },
          '/wp-json/wc/v3/products/500': { tax_class: '', tax_status: 'none' },
        },
      });
      http.put.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({
          externalProductId: '501',
          variantGroup: { ...variantGroup, externalParentProductId: '500' },
        }),
      );

      expect(putBody(1)).toMatchObject({ regular_price: '19.99' });
    });

    it("should convert a NEW variation under an existing parent at the parent's class", async () => {
      // WooCommerce creates a variation with class 'parent', so it is taxed at
      // the parent's class - converting at the standard rate would make the
      // buyer pay the wrong gross.
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: {
          '/wp-json/wc/v3/products/500': { tax_class: 'reduced-rate', tax_status: 'taxable' },
        },
      });
      http.put.mockResolvedValue({ id: 500 });
      http.post.mockResolvedValue({ id: 502 });

      await adapter.publishProduct(
        baseCommand({ variantGroup: { ...variantGroup, externalParentProductId: '500' } }),
      );

      expect(http.get).toHaveBeenCalledWith('/wp-json/wc/v3/products/500', TARGET_FIELDS);
      expect(http.post).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/500/variations',
        expect.objectContaining({ regular_price: NET_AT_REDUCED }),
      );
    });

    it("should not read the parent when an existing variation names its own class", async () => {
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: {
          '/wp-json/wc/v3/products/500/variations/501': { tax_class: '', tax_status: 'taxable' },
        },
      });
      http.put.mockResolvedValueOnce({ id: 500 }).mockResolvedValueOnce({ id: 501 });

      await adapter.publishProduct(
        baseCommand({
          externalProductId: '501',
          variantGroup: { ...variantGroup, externalParentProductId: '500' },
        }),
      );

      expect(http.get).not.toHaveBeenCalledWith('/wp-json/wc/v3/products/500', TARGET_FIELDS);
      expect(putBody(1)).toMatchObject({ regular_price: NET_AT_STANDARD });
    });

    it('should refuse terminally with TAX_RATE_UNRESOLVED when the class has no rate for the store country', async () => {
      stubStore(http, TAX_EXCLUSIVE_STORE);

      await expect(
        adapter.publishProduct(baseCommand({ commerce: { taxClass: 'luxury' } })),
      ).rejects.toMatchObject({
        name: 'ProductPublishRejectedException',
        statusCode: 0,
        errors: [expect.objectContaining({ code: 'TAX_RATE_UNRESOLVED' })],
      });
      expect(http.post).not.toHaveBeenCalled();
      expect(http.put).not.toHaveBeenCalled();
    });

    it('should refuse terminally with TAX_RATE_UNRESOLVED when the store declares no base country', async () => {
      stubStore(http, { ...TAX_EXCLUSIVE_STORE, country: '' });

      const error: unknown = await adapter
        .publishProduct(baseCommand())
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ProductPublishRejectedException);
      const rejection = error as ProductPublishRejectedException;
      expect(rejection.statusCode).toBe(0);
      expect(rejection.errors[0].code).toBe('TAX_RATE_UNRESOLVED');
      expect(rejection.errors[0].message).toContain('none is set');
      expect(http.post).not.toHaveBeenCalled();
    });

    it('should propagate a transient error reading the existing product so the job retries', async () => {
      const err = new WooCommerceHttpResponseException(503, 'Service unavailable');
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: { '/wp-json/wc/v3/products/100': err },
      });

      const result = adapter.publishProduct(baseCommand({ externalProductId: '100' }));

      await expect(result).rejects.toBe(err);
      await expect(result).rejects.not.toBeInstanceOf(ProductPublishRejectedException);
      expect(http.put).not.toHaveBeenCalled();
    });

    it('should report a vanished existing product as a target-not-found error when its tax read answers 404', async () => {
      stubStore(http, {
        ...TAX_EXCLUSIVE_STORE,
        targets: {
          '/wp-json/wc/v3/products/100': new WooCommerceHttpResponseException(404, 'Not found'),
        },
      });

      await expect(
        adapter.publishProduct(baseCommand({ externalProductId: '100' })),
      ).rejects.toBeInstanceOf(ProductPublishTargetNotFoundException);
      expect(http.put).not.toHaveBeenCalled();
    });

    it('should propagate a failed store settings read so the job retries rather than writing a guessed price', async () => {
      const err = new WooCommerceHttpResponseException(500, 'Internal Server Error');
      stubStore(http, TAX_EXCLUSIVE_STORE);
      // The general settings are the first read.
      http.get.mockRejectedValueOnce(err);

      await expect(adapter.publishProduct(baseCommand())).rejects.toBe(err);
      expect(http.post).not.toHaveBeenCalled();
    });
  });

  describe('provisionCategory', () => {
    it('should reuse an exact name+parent match and not create', async () => {
      http.get.mockResolvedValue([
        { id: 5, name: 'Gadgets', parent: 0, slug: 'gadgets' },
        { id: 6, name: 'Gadgets Pro', parent: 0, slug: 'gadgets-pro' }, // fuzzy hit, must be ignored
      ]);

      const result = await adapter.provisionCategory({
        connectionId: CONNECTION_ID,
        path: [{ sourceCategoryId: 'src-1', name: 'Gadgets' }],
      });

      expect(http.post).not.toHaveBeenCalled();
      expect(result).toEqual({ destinationCategoryId: '5' });
    });

    it('should query the category search with a large per_page so the exact match is not truncated (#1846 fix 3)', async () => {
      http.get.mockResolvedValue([{ id: 5, name: 'Gadgets', parent: 0, slug: 'gadgets' }]);

      await adapter.provisionCategory({
        connectionId: CONNECTION_ID,
        path: [{ sourceCategoryId: 'src-1', name: 'Gadgets' }],
      });

      expect(http.get).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/categories',
        expect.objectContaining({ per_page: 100 }),
      );
    });

    it('should recover from a concurrent term_exists 4xx by reusing the existing node (#1846 fix 3)', async () => {
      http.get
        .mockResolvedValueOnce([]) // first find: absent (race window)
        .mockResolvedValueOnce([{ id: 77, name: 'Gadgets', parent: 0, slug: 'gadgets' }]); // re-find after term_exists
      http.post.mockRejectedValueOnce(
        new WooCommerceHttpResponseException(400, 'Term exists', 'term_exists'),
      );

      const result = await adapter.provisionCategory({
        connectionId: CONNECTION_ID,
        path: [{ sourceCategoryId: 'src-1', name: 'Gadgets' }],
      });

      // Reused the racing winner's node; not reported as newly created.
      expect(result).toEqual({ destinationCategoryId: '77' });
    });

    it('should create missing nodes root→leaf, threading parent, and report createdPath', async () => {
      http.get
        .mockResolvedValueOnce([]) // root "Electronics" absent
        .mockResolvedValueOnce([]); // leaf "Phones" absent
      http.post
        .mockResolvedValueOnce({ id: 10, name: 'Electronics', parent: 0, slug: 'electronics' })
        .mockResolvedValueOnce({ id: 11, name: 'Phones', parent: 10, slug: 'phones' });

      const result = await adapter.provisionCategory({
        connectionId: CONNECTION_ID,
        path: [
          { sourceCategoryId: 'r', name: 'Electronics' },
          { sourceCategoryId: 'l', name: 'Phones' },
        ],
      });

      expect(http.post).toHaveBeenNthCalledWith(1, '/wp-json/wc/v3/products/categories', {
        name: 'Electronics',
        parent: 0,
      });
      expect(http.post).toHaveBeenNthCalledWith(2, '/wp-json/wc/v3/products/categories', {
        name: 'Phones',
        parent: 10,
      });
      expect(result).toEqual({ destinationCategoryId: '11', createdPath: ['10', '11'] });
    });
  });

  describe('browseCategories', () => {
    it('should list root categories with parent=0 when no parentId is given', async () => {
      http.get.mockResolvedValue([
        { id: 10, name: 'Clothing', parent: 0, slug: 'clothing' },
        { id: 11, name: 'Shoes', parent: 0, slug: 'shoes' },
      ]);

      const result = await adapter.browseCategories();

      expect(http.get).toHaveBeenCalledTimes(1);
      const [path, params] = http.get.mock.calls[0];
      expect(path).toBe('/wp-json/wc/v3/products/categories');
      expect(params).toMatchObject({ parent: 0, per_page: 100, page: 1 });
      expect(result).toEqual([
        { id: '10', name: 'Clothing', parentId: null },
        { id: '11', name: 'Shoes', parentId: null },
      ]);
    });

    it('should drill into a parent and map parentId from the parent number', async () => {
      http.get.mockResolvedValue([{ id: 20, name: 'Sneakers', parent: 11, slug: 'sneakers' }]);

      const result = await adapter.browseCategories('11');

      expect(http.get).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/categories',
        expect.objectContaining({ parent: 11, page: 1 }),
      );
      expect(result).toEqual([{ id: '20', name: 'Sneakers', parentId: '11' }]);
    });

    it('should page through until a short page is returned', async () => {
      const fullPage = Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        name: `Cat ${i + 1}`,
        parent: 0,
        slug: `cat-${i + 1}`,
      }));
      http.get
        .mockResolvedValueOnce(fullPage)
        .mockResolvedValueOnce([{ id: 101, name: 'Cat 101', parent: 0, slug: 'cat-101' }]);

      const result = await adapter.browseCategories();

      expect(http.get).toHaveBeenCalledTimes(2);
      expect(http.get).toHaveBeenNthCalledWith(
        2,
        '/wp-json/wc/v3/products/categories',
        expect.objectContaining({ page: 2 }),
      );
      expect(result).toHaveLength(101);
    });

    it('should treat a non-numeric parentId as root (parent=0)', async () => {
      http.get.mockResolvedValue([]);

      await adapter.browseCategories('not-a-number');

      expect(http.get).toHaveBeenCalledWith(
        '/wp-json/wc/v3/products/categories',
        expect.objectContaining({ parent: 0 }),
      );
    });

    it('should stop at the 50-page cap when the endpoint always returns a full page', async () => {
      const fullPage = Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        name: `Cat ${i + 1}`,
        parent: 0,
        slug: `cat-${i + 1}`,
      }));
      // Always a full page — without the cap this would loop forever.
      http.get.mockResolvedValue(fullPage);
      const warnSpy = jest
        .spyOn(
          (adapter as unknown as { logger: { warn: (msg: string) => void } }).logger,
          'warn',
        )
        .mockImplementation(() => undefined);

      const result = await adapter.browseCategories();

      expect(http.get).toHaveBeenCalledTimes(50);
      expect(result).toHaveLength(5000);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('50-page cap'));
    });
  });

  describe('getShopProductStatus (#1845)', () => {
    it.each([
      ['publish', 'published'],
      ['draft', 'draft'],
      ['pending', 'unpublished'],
      ['private', 'unpublished'],
      ['trash', 'removed'],
      ['weird-unknown', 'removed'],
    ])('should map WC status %s to neutral %s', async (wcStatus, neutral) => {
      http.get.mockResolvedValue({ id: 42, status: wcStatus });

      const result = await adapter.getShopProductStatus('42');

      expect(http.get).toHaveBeenCalledWith('/wp-json/wc/v3/products/42');
      expect(result).toEqual({ publicationStatus: neutral });
    });

    it('should map a 404 to removed (product deleted/trashed shop-side)', async () => {
      http.get.mockRejectedValue(new WooCommerceHttpResponseException(404, 'not found'));

      const result = await adapter.getShopProductStatus('999');

      expect(result).toEqual({ publicationStatus: 'removed' });
    });

    it('should propagate a non-404 transport error for worker retry', async () => {
      http.get.mockRejectedValue(new WooCommerceHttpResponseException(500, 'boom'));

      await expect(adapter.getShopProductStatus('42')).rejects.toBeInstanceOf(
        WooCommerceHttpResponseException,
      );
    });
  });

  describe('getShopVariationStatus (whole-epic review finding #2)', () => {
    it('should read the variation-scoped resource under its parent', async () => {
      http.get.mockResolvedValue({ id: 501, status: 'publish' });

      const result = await adapter.getShopVariationStatus('500', '501');

      expect(http.get).toHaveBeenCalledWith('/wp-json/wc/v3/products/500/variations/501');
      expect(result).toEqual({ publicationStatus: 'published' });
    });

    it('should map a 404 to removed (variation deleted/trashed shop-side)', async () => {
      http.get.mockRejectedValue(new WooCommerceHttpResponseException(404, 'not found'));

      const result = await adapter.getShopVariationStatus('500', '999');

      expect(result).toEqual({ publicationStatus: 'removed' });
    });

    it('should propagate a non-404 transport error for worker retry', async () => {
      http.get.mockRejectedValue(new WooCommerceHttpResponseException(500, 'boom'));

      await expect(adapter.getShopVariationStatus('500', '501')).rejects.toBeInstanceOf(
        WooCommerceHttpResponseException,
      );
    });
  });

  describe('listAttributes / listAttributeTerms (#1835)', () => {
    it('should list global attributes mapped to neutral ShopAttribute nodes', async () => {
      http.get.mockResolvedValue([
        { id: 6, name: 'Color', slug: 'pa_color' },
        { id: 7, name: 'Size', slug: 'pa_size' },
      ]);

      const result = await adapter.listAttributes();

      const [path, params] = http.get.mock.calls[0];
      expect(path).toBe('/wp-json/wc/v3/products/attributes');
      expect(params).toMatchObject({ per_page: 100, page: 1 });
      expect(result).toEqual([
        { id: '6', name: 'Color', slug: 'pa_color' },
        { id: '7', name: 'Size', slug: 'pa_size' },
      ]);
    });

    it('should list an attribute terms via the terms subresource', async () => {
      http.get.mockResolvedValue([
        { id: 31, name: 'Red', slug: 'red' },
        { id: 32, name: 'Blue', slug: 'blue' },
      ]);

      const result = await adapter.listAttributeTerms('6');

      expect(http.get.mock.calls[0][0]).toBe('/wp-json/wc/v3/products/attributes/6/terms');
      expect(result).toEqual([
        { id: '31', name: 'Red', slug: 'red' },
        { id: '32', name: 'Blue', slug: 'blue' },
      ]);
    });

    it('should page through terms until a short page is returned', async () => {
      const fullPage = Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        name: `Term ${i + 1}`,
        slug: `term-${i + 1}`,
      }));
      http.get
        .mockResolvedValueOnce(fullPage)
        .mockResolvedValueOnce([{ id: 101, name: 'Term 101', slug: 'term-101' }]);

      const result = await adapter.listAttributeTerms('6');

      expect(http.get).toHaveBeenCalledTimes(2);
      expect(http.get).toHaveBeenNthCalledWith(
        2,
        '/wp-json/wc/v3/products/attributes/6/terms',
        expect.objectContaining({ page: 2 }),
      );
      expect(result).toHaveLength(101);
    });
  });
});
