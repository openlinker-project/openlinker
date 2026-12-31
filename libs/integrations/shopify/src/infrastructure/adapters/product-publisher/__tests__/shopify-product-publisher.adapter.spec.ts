import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  isCategoryProvisioner,
  isShopAttributeReader,
  isShopCategoryBrowser,
  isShopCurrencyDeclarer,
  isShopProductPriceUpdater,
  isShopProductVisibilityWriter,
  isShopProductStatusReader,
  isShopVariantGroupPublisher,
  ProductPublishRejectedException,
  type PublishProductCommand,
} from '@openlinker/core/listings';

import type { ShopifyGraphqlClient } from '../../../http/shopify-graphql-client';
import type { ShopifyShopContextProvider } from '../../../shop-context/shopify-shop-context.provider';
import type { ShopifyTaxRateReader } from '../../../tax/shopify-tax-rate.reader';
import { ShopifyUserErrorsException } from '../../../../domain/exceptions/shopify-user-errors.exception';
import { ShopifyProductPublisherAdapter } from '../shopify-product-publisher.adapter';

const LOCATION = 'gid://shopify/Location/1';

/** The reason lives in `errors[].message`; the exception message stays neutral (core contract). */
async function expectRejected(promise: Promise<unknown>, reason: RegExp): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProductPublishRejectedException);
  expect((error as ProductPublishRejectedException).errors.map((e) => e.message).join(' | ')).toMatch(reason);
}

function cmd(overrides: Partial<PublishProductCommand> = {}): PublishProductCommand {
  return {
    internalVariantId: 'v1',
    connectionId: 'c1',
    destinationCategoryIds: [],
    price: { amount: 123, currency: 'PLN' },
    stock: 7,
    status: 'draft',
    content: { title: 'Shirt' },
    taxRate: '23',
    ...overrides,
  } as PublishProductCommand;
}

const product = (variantId = 'gid://shopify/ProductVariant/9'): Record<string, unknown> => ({
  id: 'gid://shopify/Product/5',
  status: 'DRAFT',
  media: { nodes: [] },
  collections: { nodes: [] },
  options: [{ name: 'Title' }],
  variants: { nodes: [{ id: variantId, selectedOptions: [{ name: 'Title', value: 'Default Title' }], inventoryItem: null }] },
});

interface Harness {
  readonly adapter: ShopifyProductPublisherAdapter;
  readonly query: jest.Mock;
  readonly mutate: jest.Mock;
  readonly taxRead: jest.Mock;
}

function build(
  options: { taxesIncluded?: boolean; capabilities?: string[]; rate?: string | null } = {},
): Harness {
  const query = jest.fn();
  const mutate = jest.fn();
  const taxRead = jest
    .fn()
    .mockResolvedValue(
      options.rate === null
        ? { kind: 'unknown', reason: 'not-configured' }
        : { kind: 'resolved', code: options.rate ?? '23', countryIso2: 'PL' },
    );
  const shopContext = {
    get: jest.fn().mockResolvedValue({
      currencyCode: 'PLN',
      taxesIncluded: options.taxesIncluded ?? false,
      locationGid: LOCATION,
    }),
  } as unknown as ShopifyShopContextProvider;
  const connection = {
    id: 'c1',
    adapterKey: 'shopify.admin.v1',
    enabledCapabilities: options.capabilities ?? ['ProductPublisher'],
  } as unknown as Connection;
  const adapter = new ShopifyProductPublisherAdapter(
    { query, mutate } as unknown as ShopifyGraphqlClient,
    shopContext,
    connection,
    { read: taxRead } as unknown as ShopifyTaxRateReader,
  );
  return { adapter, query, mutate, taxRead };
}

describe('ShopifyProductPublisherAdapter', () => {
  it('should declare the sub-capabilities core narrows it by', () => {
    const { adapter } = build();

    expect(isCategoryProvisioner(adapter)).toBe(true);
    expect(isShopCategoryBrowser(adapter)).toBe(true);
    expect(isShopAttributeReader(adapter)).toBe(true);
    expect(isShopCurrencyDeclarer(adapter)).toBe(true);
    expect(isShopProductPriceUpdater(adapter)).toBe(true);
    expect(isShopProductVisibilityWriter(adapter)).toBe(true);
    expect(isShopProductStatusReader(adapter)).toBe(true);
    expect(isShopVariantGroupPublisher(adapter) && adapter.publishesVariantGroups()).toBe(true);
  });

  describe('getShopProductStatus (#4192)', () => {
    it.each([
      ['ACTIVE', 'published'],
      ['DRAFT', 'draft'],
      ['ARCHIVED', 'unpublished'],
    ])('should map a product %s to %s', async (native, expected) => {
      const h = build();
      h.query.mockResolvedValueOnce({ node: { __typename: 'Product', status: native } });

      await expect(h.adapter.getShopProductStatus('5')).resolves.toEqual({ publicationStatus: expected });
      expect((h.query.mock.calls[0] as unknown[])[1]).toEqual({ id: 'gid://shopify/Product/5' });
    });

    it('should report removed when Shopify no longer knows the product', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({ node: null });

      await expect(h.adapter.getShopProductStatus('5')).resolves.toEqual({ publicationStatus: 'removed' });
    });

    it('should read a grouped variant through its product and report removed when the variant is gone', async () => {
      const h = build();
      h.query
        .mockResolvedValueOnce({ node: { __typename: 'ProductVariant', product: { status: 'DRAFT' } } })
        .mockResolvedValueOnce({ node: null });

      await expect(h.adapter.getShopVariationStatus('5', '9')).resolves.toEqual({ publicationStatus: 'draft' });
      expect((h.query.mock.calls[0] as unknown[])[1]).toEqual({ id: 'gid://shopify/ProductVariant/9' });
      await expect(h.adapter.getShopVariationStatus('5', '9')).resolves.toEqual({ publicationStatus: 'removed' });
    });

    it('should propagate a transport failure instead of claiming removed', async () => {
      const h = build();
      h.query.mockRejectedValueOnce(new Error('boom'));

      await expect(h.adapter.getShopProductStatus('5')).rejects.toThrow('boom');
    });
  });

  describe('setShopProductVisibility', () => {
    it('should write DRAFT and nothing else when hiding a product', async () => {
      const h = build();
      h.mutate.mockResolvedValueOnce({});

      await h.adapter.setShopProductVisibility({ externalProductId: '5', visible: false });

      expect(h.mutate).toHaveBeenCalledTimes(1);
      const [, variables, field] = h.mutate.mock.calls[0] as [string, { product: unknown }, string];
      expect(variables.product).toEqual({ id: 'gid://shopify/Product/5', status: 'DRAFT' });
      expect(field).toBe('productUpdate');
      expect(h.query).not.toHaveBeenCalled();
    });

    it('should write ACTIVE and republish to the Online Store when showing a product', async () => {
      const h = build();
      h.mutate.mockResolvedValue({});
      h.query.mockResolvedValue({ publications: { nodes: [{ id: 'gid://shopify/Publication/1', catalog: { title: 'Online Store' } }] } });

      await h.adapter.setShopProductVisibility({ externalProductId: '5', visible: true });

      const [, variables] = h.mutate.mock.calls[0] as [string, { product: unknown }];
      expect(variables.product).toEqual({ id: 'gid://shopify/Product/5', status: 'ACTIVE' });
    });

    it('should map a shop refusal to a neutral publish exception', async () => {
      const h = build();
      h.mutate.mockRejectedValueOnce(
        new ShopifyUserErrorsException('productUpdate', [{ field: ['id'], message: 'Product does not exist' }]),
      );

      await expect(
        h.adapter.setShopProductVisibility({ externalProductId: '5', visible: false }),
      ).rejects.toBeDefined();
    });
  });

  describe('publishProduct', () => {
    it('should create a simple product with the net price and its stock at the location', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({ c0: null });
      h.mutate.mockResolvedValueOnce({ product: product() });

      await expect(h.adapter.publishProduct(cmd())).resolves.toEqual({
        externalProductId: '5',
        externalVariantId: '9',
        status: 'draft',
      });

      const [, variables, field] = h.mutate.mock.calls[0] as [string, { input: Record<string, unknown> }, string];
      expect(field).toBe('productSet');
      expect(variables.input).toMatchObject({
        status: 'DRAFT',
        title: 'Shirt',
        variants: [
          {
            price: '100.00',
            inventoryQuantities: [{ locationId: LOCATION, name: 'available', quantity: 7 }],
          },
        ],
      });
    });

    it('should stamp a created simple product with a marker keyed by the internal variant id', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({ c0: null });
      h.mutate.mockResolvedValueOnce({ product: product() });

      await h.adapter.publishProduct(cmd());

      const [, variables] = h.mutate.mock.calls[0] as [
        string,
        { input: { handle: string; metafields: Array<{ key: string; value: string }> } },
      ];
      expect(variables.input.handle).toMatch(/^shirt-ol[0-9a-f]{8}$/);
      expect(variables.input.metafields[0]).toMatchObject({ value: 'v1' });
    });

    it('should write the parameters of a product in no collection as metafields (#4772)', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({ c0: null });
      h.mutate.mockResolvedValueOnce({ product: product() });

      await h.adapter.publishProduct(
        cmd({ parameters: [{ id: 'Material', values: ['Cotton'], section: 'product' }] }),
      );

      const call = h.mutate.mock.calls.find((c: unknown[]) => c[2] === 'metafieldsSet') as
        | [string, { metafields: Array<Record<string, unknown>> }, string]
        | undefined;
      expect(call?.[1].metafields).toEqual([
        expect.objectContaining({ ownerId: 'gid://shopify/Product/5', value: 'Cotton' }),
      ]);
    });

    it('should adopt the product a timed-out create already made instead of creating a second one', async () => {
      const h = build();
      h.query
        .mockResolvedValueOnce({
          c0: { id: 'gid://shopify/Product/5', handle: 'x', createdAt: 't', marker: { value: 'v1' } },
        })
        .mockResolvedValueOnce({ product: product() });
      h.mutate.mockResolvedValueOnce({ product: product() });

      await h.adapter.publishProduct(cmd());

      const [, variables] = h.mutate.mock.calls[0] as [string, { identifier: { id: string } | null }];
      expect(variables.identifier).toEqual({ id: 'gid://shopify/Product/5' });
    });

    it('should not adopt a product holding the handle that carries another marker', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({
        c0: { id: 'gid://shopify/Product/8', handle: 'x', createdAt: 't', marker: { value: 'other' } },
      });
      h.mutate.mockResolvedValueOnce({ product: product() });

      await h.adapter.publishProduct(cmd());

      const [, variables] = h.mutate.mock.calls[0] as [string, { identifier: unknown }];
      expect(variables.identifier).toBeNull();
    });

    it('should send the gross price to a shop that enters prices with tax', async () => {
      const h = build({ taxesIncluded: true });
      h.query.mockResolvedValueOnce({ c0: null });
      h.mutate.mockResolvedValueOnce({ product: product() });

      await h.adapter.publishProduct(cmd({ taxRate: undefined }));

      const [, variables] = h.mutate.mock.calls[0] as [string, { input: { variants: Array<{ price: string }> } }];
      expect(variables.input.variants[0].price).toBe('123.00');
    });

    it('should refuse a tax-exclusive shop when the catalogue holds no rate', async () => {
      const h = build();

      await expectRejected(h.adapter.publishProduct(cmd({ taxRate: undefined })), /VAT rate/);
      expect(h.mutate).not.toHaveBeenCalled();
    });

    it('should refuse a price in another currency', async () => {
      const h = build();

      await expectRejected(h.adapter.publishProduct(cmd({ price: { amount: 10, currency: 'EUR' } })), /currency/);
    });

    it('should refuse to update a product that no longer has exactly one variant', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({
        product: { ...product(), variants: { nodes: [{ id: 'a' }, { id: 'b' }] } },
      });

      await expectRejected(h.adapter.publishProduct(cmd({ externalProductId: '5' })), /2 variants/);
      expect(h.mutate).not.toHaveBeenCalled();
    });
  });

  describe('publishProduct with keepShopState (#4710)', () => {
    it('should write back the status the product has and set no stock on an update', async () => {
      const h = build();
      const target = { ...product(), status: 'ACTIVE' };
      h.query.mockResolvedValue({ product: target, node: target });
      h.mutate.mockResolvedValue({ product: target });

      const result = await h.adapter.publishProduct(
        cmd({ externalProductId: '5', status: 'draft', keepShopState: true }),
      );

      const fields = h.mutate.mock.calls.map((call: unknown[]) => String(call[2]));
      const [, variables] = h.mutate.mock.calls[0] as [string, { input: Record<string, unknown> }];
      expect(variables.input.status).toBe('ACTIVE');
      expect(JSON.stringify(variables.input)).not.toContain('inventoryQuantities');
      expect(fields).not.toContain('inventorySetQuantities');
      expect(result.status).toBe('published');
    });

    it('should not put a hidden product back on the online store', async () => {
      const h = build();
      const target = product();
      h.query.mockResolvedValue({ product: target, node: target });
      h.mutate.mockResolvedValue({ product: target });

      await h.adapter.publishProduct(cmd({ externalProductId: '5', status: 'published', keepShopState: true }));

      const [, variables] = h.mutate.mock.calls[0] as [string, { input: Record<string, unknown> }];
      expect(variables.input.status).toBe('DRAFT');
      expect(h.mutate.mock.calls.map((call: unknown[]) => String(call[2]))).not.toContain('publishablePublish');
    });
  });

  describe('updateShopProductPrice', () => {
    it('should write the net price from the variant rate on a tax-exclusive shop', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({
        nodes: [{ __typename: 'ProductVariant', id: 'gid://shopify/ProductVariant/9', product: { id: 'gid://shopify/Product/5' } }],
      });
      h.mutate.mockResolvedValueOnce({});

      await h.adapter.updateShopProductPrice({
        externalProductId: '9',
        externalParentProductId: '5',
        price: { amount: '123.00', currency: 'PLN' },
      } as never);

      const [, variables] = h.mutate.mock.calls[0] as [string, { variants: unknown[] }];
      expect(variables.variants).toEqual([{ id: 'gid://shopify/ProductVariant/9', price: '100.00' }]);
    });

    it('should refuse when the variant rate is unknown', async () => {
      const h = build({ rate: null });
      h.query.mockResolvedValueOnce({
        nodes: [{ __typename: 'ProductVariant', id: 'gid://shopify/ProductVariant/9', product: { id: 'gid://shopify/Product/5' } }],
      });

      await expectRejected(
        h.adapter.updateShopProductPrice({
          externalProductId: '9',
          externalParentProductId: '5',
          price: { amount: '123.00', currency: 'PLN' },
        } as never),
        /VAT rate/,
      );
      expect(h.mutate).not.toHaveBeenCalled();
    });
  });

  describe('browseCategories', () => {
    it('should list manual collections flat and nothing under a parent', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({
        collections: {
          nodes: [{ id: 'gid://shopify/Collection/3', title: 'Shirts' }],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      });

      await expect(h.adapter.browseCategories()).resolves.toEqual([{ id: '3', name: 'Shirts', parentId: null }]);
      await expect(h.adapter.browseCategories('3')).resolves.toEqual([]);
      expect(h.query).toHaveBeenCalledTimes(1);
    });
  });

  describe('provisionCategory', () => {
    it('should reuse the collection that already holds the path handle', async () => {
      const h = build();
      h.query.mockResolvedValueOnce({ collectionByIdentifier: { id: 'gid://shopify/Collection/8', handle: 'men-shoes' } });

      await expect(
        h.adapter.provisionCategory({
          path: [
            { sourceCategoryId: '1', name: 'Men' },
            { sourceCategoryId: '2', name: 'Shoes' },
          ],
        } as never),
      ).resolves.toEqual({ destinationCategoryId: '8' });
      expect(h.query).toHaveBeenCalledWith(expect.any(String), { handle: 'men-shoes' });
      expect(h.mutate).not.toHaveBeenCalled();
    });
  });
});
