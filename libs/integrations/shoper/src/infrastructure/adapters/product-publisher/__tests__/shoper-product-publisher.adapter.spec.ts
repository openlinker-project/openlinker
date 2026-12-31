import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
  type PublishProductCommand,
} from '@openlinker/core/listings';

import { ShoperApiError } from '../../../../domain/exceptions/shoper-api.error';
import { ShoperNetworkError } from '../../../../domain/exceptions/shoper-network.error';
import type { ShoperHttpClient } from '../../../http/shoper-http-client';
import type { ShoperShopContextProvider } from '../../../shop-context/shoper-shop-context.provider';
import { MAP_CONTEXT } from '../../../__tests__/shoper-test-data';
import type { ShoperProductWriteBody } from '../../../../domain/types/shoper-product-write.types';
import { ShoperProductPublisherAdapter } from '../shoper-product-publisher.adapter';

function command(overrides: Partial<PublishProductCommand> = {}): PublishProductCommand {
  return {
    internalVariantId: 'ol_variant_1',
    connectionId: 'conn-1',
    destinationCategoryIds: ['38'],
    price: { amount: 12.34, currency: 'PLN' },
    stock: 5,
    status: 'published',
    sku: 'SKU-1',
    barcode: '4006381333931',
    weight: 0.5,
    content: { title: 'Misa', description: '<p>opis</p>' },
    ...overrides,
  };
}

interface Harness {
  adapter: ShoperProductPublisherAdapter;
  post: jest.Mock;
  put: jest.Mock;
  get: jest.Mock;
}

/** The body of the first write a mock received. */
function bodyOf(write: jest.Mock): ShoperProductWriteBody {
  return (write.mock.calls[0] as [string, ShoperProductWriteBody])[1];
}

function setup(context: Partial<typeof MAP_CONTEXT> = {}): Harness {
  const post = jest.fn().mockResolvedValue({ status: 200, data: 130 });
  const put = jest.fn().mockResolvedValue({ status: 200, data: 1 });
  // A product with no image: `main_image` is null in Shoper's answer.
  const get = jest
    .fn()
    .mockResolvedValue({ status: 200, data: { main_image: null, stock: { stock_id: '418' } } });
  const adapter = new ShoperProductPublisherAdapter(
    { post, put, get } as unknown as ShoperHttpClient,
    { get: () => Promise.resolve({ ...MAP_CONTEXT, ...context }) } as unknown as ShoperShopContextProvider,
    { id: 'conn-1', adapterKey: 'shoper.restapi.v1' } as unknown as Connection,
  );
  return { adapter, post, put, get };
}

describe('ShoperProductPublisherAdapter', () => {
  describe('create', () => {
    it('should POST the product and return the id Shoper answers', async () => {
      const { adapter, post, put } = setup();

      const result = await adapter.publishProduct(command());

      expect(result).toEqual({ externalProductId: '130', externalVariantId: '418', status: 'published' });
      expect(put).not.toHaveBeenCalled();
      expect(post).toHaveBeenCalledWith('/products', {
        translations: { pl_PL: { active: 1, name: 'Misa', description: '<p>opis</p>' } },
        category_id: 38,
        categories: [38],
        stock: { price: 12.34, stock: 5, code: 'SKU-1', ean: '4006381333931', weight: 0.5 },
      });
    });

    it('should place the product in every destination category, the first being the main one', async () => {
      const { adapter, post } = setup();

      await adapter.publishProduct(command({ destinationCategoryIds: ['38', '45'] }));

      expect(bodyOf(post)).toMatchObject({ category_id: 38, categories: [38, 45] });
    });

    it('should send a draft as active 0', async () => {
      const { adapter, post } = setup();

      const result = await adapter.publishProduct(command({ status: 'draft' }));

      expect(result.status).toBe('draft');
      expect(bodyOf(post).translations.pl_PL?.active).toBe(0);
    });

    it('should address the texts by the shop default language', async () => {
      const { adapter, post } = setup({ language: 'en_US' });

      await adapter.publishProduct(command());

      expect(Object.keys(bodyOf(post).translations)).toEqual(['en_US']);
    });
  });

  describe('update', () => {
    it('should PUT the already mapped product and never POST a second one', async () => {
      const { adapter, post, put } = setup();

      const result = await adapter.publishProduct(command({ externalProductId: '130' }));

      expect(result.externalProductId).toBe('130');
      expect(result.externalVariantId).toBe('418');
      expect(post).not.toHaveBeenCalled();
      expect(put).toHaveBeenCalledWith('/products/130', expect.objectContaining({ category_id: 38 }));
    });

    it('should leave categories and the title alone when the update carries none', async () => {
      const { adapter, put } = setup();

      await adapter.publishProduct(
        command({ externalProductId: '130', destinationCategoryIds: [], content: undefined }),
      );

      const body = bodyOf(put);
      expect(body.category_id).toBeUndefined();
      expect(body.categories).toBeUndefined();
      expect(body.translations.pl_PL?.name).toBeUndefined();
    });

    it('should keep the stock and send the current visibility back when the shop owns them (keepShopState)', async () => {
      const { adapter, put, get } = setup();
      get.mockResolvedValue({
        status: 200,
        data: { translations: { pl_PL: { active: '0' } }, main_image: null, stock: { stock_id: '418' } },
      });

      const result = await adapter.publishProduct(command({ externalProductId: '130', keepShopState: true }));

      const body = bodyOf(put);
      expect(body.stock).not.toHaveProperty('stock');
      expect(body.stock?.price).toBe(12.34);
      expect(body.translations.pl_PL?.active).toBe(0);
      expect(result.status).toBe('draft');
    });

    it('should write the opening stock and visibility of a product it creates, even with keepShopState', async () => {
      const { adapter, post } = setup();

      await adapter.publishProduct(command({ keepShopState: true }));

      const body = bodyOf(post);
      expect(body.stock?.stock).toBe(5);
      expect(body.translations.pl_PL?.active).toBe(1);
    });

    it('should report a stale mapping when Shoper says the product is gone', async () => {
      const { adapter, put } = setup();
      put.mockRejectedValue(new ShoperApiError(404, 'invalid_request', 'Resource not found'));

      await expect(adapter.publishProduct(command({ externalProductId: '999' }))).rejects.toBeInstanceOf(
        ProductPublishTargetNotFoundException,
      );
    });
  });

  // Shoper order lines carry the stock id, not the product id, so this is what
  // lets an order for a published product be matched back to its variant.
  describe('variant id (default stock)', () => {
    it('should read the product back once and report its default stock id', async () => {
      const { adapter, get } = setup();

      const result = await adapter.publishProduct(command());

      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith('/products/130');
      expect(result.externalVariantId).toBe('418');
    });

    it('should accept a numeric stock id', async () => {
      const { adapter, get } = setup();
      get.mockResolvedValue({ status: 200, data: { main_image: null, stock: { stock_id: 419 } } });

      const result = await adapter.publishProduct(command());

      expect(result.externalVariantId).toBe('419');
    });

    it('should omit the variant id, not fail the publish, when the read-back fails', async () => {
      const { adapter, get } = setup();
      get.mockRejectedValue(new ShoperNetworkError('timed out'));

      const result = await adapter.publishProduct(command());

      expect(result.externalProductId).toBe('130');
      expect(result).not.toHaveProperty('externalVariantId');
      expect(result).not.toHaveProperty('warnings');
    });

    it('should omit the variant id when Shoper reports no stock for the product', async () => {
      const { adapter, get } = setup();
      get.mockResolvedValue({ status: 200, data: { main_image: null, stock: null } });

      const result = await adapter.publishProduct(command());

      expect(result).not.toHaveProperty('externalVariantId');
    });

    it('should share the one read with the image check on a re-publish', async () => {
      const { adapter, get } = setup();

      await adapter.publishProduct(
        command({ externalProductId: '130', content: { title: 'Misa', imageUrls: ['https://x/a.png'] } }),
      );

      expect(get).toHaveBeenCalledTimes(1);
    });

    it('should still say the images were skipped when the read-back fails on a re-publish', async () => {
      const { adapter, get } = setup();
      get.mockRejectedValue(new ShoperNetworkError('timed out'));

      const result = await adapter.publishProduct(
        command({ externalProductId: '130', content: { title: 'Misa', imageUrls: ['https://x/a.png'] } }),
      );

      expect(result.warnings).toEqual([expect.stringContaining('could not be read')]);
    });
  });

  describe('refusals', () => {
    async function refusal(promise: Promise<unknown>): Promise<ProductPublishRejectedException> {
      const error: unknown = await promise.then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ProductPublishRejectedException);
      return error as ProductPublishRejectedException;
    }

    it('should refuse a variant with no choice that tells it apart, without calling the shop', async () => {
      const { adapter, post, put, get } = setup();

      const error = await refusal(
        adapter.publishProduct(
          command({ variantGroup: { groupId: 'g', attributes: [], groupAttributeValues: {} } }),
        ),
      );

      expect(error.errors[0]?.code).toBe('shoper_variant_choice_missing');
      expect(post).not.toHaveBeenCalled();
      expect(put).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    });

    it('should refuse a create with no category, because Shoper requires one', async () => {
      const { adapter, post } = setup();

      const error = await refusal(adapter.publishProduct(command({ destinationCategoryIds: [] })));

      expect(error.errors[0]?.code).toBe('shoper_category_required');
      expect(post).not.toHaveBeenCalled();
    });

    it('should refuse a category that is not a Shoper id', async () => {
      const { adapter } = setup();

      const error = await refusal(adapter.publishProduct(command({ destinationCategoryIds: ['abc'] })));

      expect(error.errors[0]?.code).toBe('shoper_category_invalid');
    });

    it('should refuse a create with no title', async () => {
      const { adapter } = setup();

      const error = await refusal(adapter.publishProduct(command({ content: { description: 'x' } })));

      expect(error.errors[0]?.code).toBe('shoper_name_required');
    });

    it("should surface Shoper's own rejection (invalid EAN) as a rejected publish", async () => {
      const { adapter, post } = setup();
      post.mockRejectedValue(
        new ShoperApiError(400, 'invalid_request', "Wartość pola 'ean' jest niepoprawna: Wymagany jest poprawny kod kreskowy"),
      );

      const error = await refusal(adapter.publishProduct(command({ barcode: '123' })));

      expect(error.statusCode).toBe(400);
      expect(error.errors[0]).toMatchObject({ code: 'invalid_request' });
      expect(error.errors[0]?.message).toContain('kod kreskowy');
    });
  });

  describe('transient failures', () => {
    it.each([
      ['429', new ShoperApiError(429, 'too_many_requests')],
      ['503', new ShoperApiError(503)],
      ['401', new ShoperApiError(401, 'unauthorized')],
      ['network', new ShoperNetworkError('boom')],
    ])('should let a %s propagate untouched so the job retries', async (_name, failure) => {
      const { adapter, post } = setup();
      post.mockRejectedValue(failure);

      await expect(adapter.publishProduct(command())).rejects.toBe(failure);
    });

    it('should refuse, not retry, when Shoper answers a create without an id, since the product may exist', async () => {
      const { adapter, post } = setup();
      post.mockResolvedValue({ status: 200, data: { ok: true } });

      const error: unknown = await adapter.publishProduct(command()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ProductPublishRejectedException);
      expect((error as ProductPublishRejectedException).errors[0]?.code).toBe('shoper_create_answer_unreadable');
    });
  });

  describe('warnings', () => {
    it('should report the fields it does not publish instead of dropping them silently', async () => {
      const { adapter } = setup();

      const result = await adapter.publishProduct(
        command({
          content: { title: 'Misa', tags: ['a'] },
          commerce: { dimensions: { length: 1 } },
        }),
      );

      expect(result.warnings).toEqual(
        expect.arrayContaining([
          expect.stringContaining('Tags'),
          expect.stringContaining('dimensions'),
        ]),
      );
    });

    it('should not write stock on a multi-warehouse shop, and say so', async () => {
      const { adapter, post } = setup({ warehousesEnabled: true });

      const result = await adapter.publishProduct(command());

      expect(bodyOf(post).stock?.stock).toBeUndefined();
      expect(result.warnings).toEqual([expect.stringContaining('multi-warehouse')]);
    });

    it("should refuse a price in another currency than the shop's, without calling the shop", async () => {
      const { adapter, post } = setup();

      const error: unknown = await adapter
        .publishProduct(command({ price: { amount: 10, currency: 'EUR' } }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ProductPublishRejectedException);
      expect((error as ProductPublishRejectedException).errors[0]?.code).toBe('shoper_currency_mismatch');
      expect(post).not.toHaveBeenCalled();
    });

    it('should omit the warnings field when there is nothing to report', async () => {
      const { adapter } = setup();

      const result = await adapter.publishProduct(command());

      expect(result).not.toHaveProperty('warnings');
    });
  });

  describe('images', () => {
    const imageCalls = (post: jest.Mock): [string, { product_id: number; url: string; name?: string }][] =>
      (post.mock.calls as [string, { product_id: number; url: string; name?: string }][]).filter(
        ([path]) => path === '/product-images',
      );

    it('should send every image, in order, to the new product, the title being its alternative text', async () => {
      const { adapter, post } = setup();

      const result = await adapter.publishProduct(
        command({ content: { title: 'Misa', imageUrls: ['https://x/a.png', 'https://x/b.png'] } }),
      );

      expect(imageCalls(post).map(([, body]) => body)).toEqual([
        { product_id: 130, url: 'https://x/a.png', name: 'Misa' },
        { product_id: 130, url: 'https://x/b.png', name: 'Misa' },
      ]);
      expect(result).not.toHaveProperty('warnings');
    });

    it('should not upload a second time to a product that already has images', async () => {
      const { adapter, post, get } = setup();
      get.mockResolvedValue({ status: 200, data: { main_image: { gfx_id: '1' } } });

      const result = await adapter.publishProduct(
        command({ externalProductId: '130', content: { title: 'Misa', imageUrls: ['https://x/a.png'] } }),
      );

      expect(imageCalls(post)).toHaveLength(0);
      expect(result.warnings).toEqual([expect.stringContaining('already has images')]);
    });

    it('should add the images to an existing product that has none', async () => {
      const { adapter, post } = setup();

      await adapter.publishProduct(
        command({ externalProductId: '130', content: { title: 'Misa', imageUrls: ['https://x/a.png'] } }),
      );

      expect(imageCalls(post)).toHaveLength(1);
    });

    it('should turn a refused image into a warning and carry on with the rest, never failing the publish', async () => {
      const { adapter, post } = setup();
      post.mockImplementation((path: string, body: { url?: string }) =>
        path === '/product-images' && body.url === 'https://x/a.png'
          ? Promise.reject(new ShoperApiError(400, 'invalid_request', "Url 'https://x/a.png' is not valid"))
          : Promise.resolve({ status: 200, data: 130 }),
      );

      const result = await adapter.publishProduct(
        command({ content: { title: 'Misa', imageUrls: ['https://x/a.png', 'https://x/b.png'] } }),
      );

      expect(result.externalProductId).toBe('130');
      expect(imageCalls(post)).toHaveLength(2);
      expect(result.warnings).toEqual([expect.stringContaining('https://x/a.png')]);
    });

    it('should not throw on a network failure while sending an image, because the product already exists', async () => {
      const { adapter, post } = setup();
      post.mockImplementation((path: string) =>
        path === '/product-images'
          ? Promise.reject(new ShoperNetworkError('timed out'))
          : Promise.resolve({ status: 200, data: 130 }),
      );

      const result = await adapter.publishProduct(
        command({ content: { title: 'Misa', imageUrls: ['https://x/a.png'] } }),
      );

      expect(result.externalProductId).toBe('130');
      expect(result.warnings).toEqual([expect.stringContaining('timed out')]);
    });

    it('should not send a URL that is not an absolute http(s) address, and say so', async () => {
      const { adapter, post } = setup();

      const result = await adapter.publishProduct(
        command({ content: { title: 'Misa', imageUrls: ['/img/a.png', 'ftp://x/a.png'] } }),
      );

      expect(imageCalls(post)).toHaveLength(0);
      expect(result.warnings).toHaveLength(2);
    });

    it('should send only the first ten images and say what it left out', async () => {
      const { adapter, post } = setup();
      const urls = Array.from({ length: 12 }, (_v, i) => `https://x/${i}.png`);

      const result = await adapter.publishProduct(command({ content: { title: 'Misa', imageUrls: urls } }));

      expect(imageCalls(post)).toHaveLength(10);
      expect(result.warnings).toHaveLength(2);
    });

    it('should send a repeated URL once', async () => {
      const { adapter, post } = setup();

      await adapter.publishProduct(
        command({ content: { title: 'Misa', imageUrls: ['https://x/a.png', 'https://x/a.png'] } }),
      );

      expect(imageCalls(post)).toHaveLength(1);
    });
  });

  describe('attributes', () => {
    const COLOUR = {
      attribute_id: '28',
      attribute_group_id: '8',
      name: 'Kolor',
      type: '2',
      options: [{ option_id: '113', value: 'Serenity' }],
    };
    const envelope = (list: unknown[]): { status: number; data: unknown } => ({
      status: 200,
      data: { list, count: String(list.length), pages: 1, page: 1 },
    });

    /** Answers the attribute reads, and `product` for `GET /products/:id`. */
    function routeGets(get: jest.Mock, product: unknown = { category_id: '45', main_image: null, stock: { stock_id: '418' } }): void {
      get.mockImplementation((path: string) => {
        if (path === '/attributes/28') return Promise.resolve({ status: 200, data: COLOUR });
        if (path === '/attribute-groups') {
          return Promise.resolve(envelope([{ attribute_group_id: '8', categories: [45, 38] }]));
        }
        if (path === '/attributes') return Promise.resolve(envelope([COLOUR]));
        return Promise.resolve({ status: 200, data: product });
      });
    }

    it('should send the picked attribute as a flat id to option-text map on create', async () => {
      const { adapter, post, get } = setup();
      routeGets(get);

      const result = await adapter.publishProduct(
        command({ parameters: [{ id: '28', values: ['Serenity'], valuesIds: ['113'], section: 'product' }] }),
      );

      expect(bodyOf(post).attributes).toEqual({ '28': 'Serenity' });
      expect(result).not.toHaveProperty('warnings');
    });

    it('should read the current category before an update that names none, and check the binding against it', async () => {
      const { adapter, put, get } = setup();
      routeGets(get, { category_id: '12', main_image: null, stock: { stock_id: '418' } });

      const result = await adapter.publishProduct(
        command({
          externalProductId: '95',
          destinationCategoryIds: [],
          parameters: [{ id: '28', valuesIds: ['113'], section: 'product' }],
        }),
      );

      expect(get).toHaveBeenCalledWith('/products/95');
      expect(bodyOf(put).attributes).toBeUndefined();
      expect(result.warnings).toEqual([expect.stringContaining('not bound to category 12')]);
    });

    it('should report a stale mapping when the product to update is gone before anything is written', async () => {
      const { adapter, put, get } = setup();
      get.mockRejectedValue(new ShoperApiError(404, 'invalid_request', 'Resource not found'));

      await expect(
        adapter.publishProduct(
          command({
            externalProductId: '999',
            destinationCategoryIds: [],
            parameters: [{ id: '28', valuesIds: ['113'], section: 'product' }],
          }),
        ),
      ).rejects.toBeInstanceOf(ProductPublishTargetNotFoundException);
      expect(put).not.toHaveBeenCalled();
    });

    it('should read no attribute when the command carries no parameters', async () => {
      const { adapter, get } = setup();

      await adapter.publishProduct(command());

      expect((get.mock.calls as [string][]).some(([path]) => path.startsWith('/attribute'))).toBe(false);
    });
  });

  describe('duplicate product code', () => {
    const duplicate = (): ShoperApiError =>
      new ShoperApiError(400, 'invalid_request', "Wartość pola 'code' już istnieje");
    const productsPage = (rows: { product_id: string; code: string | null }[]): { status: number; data: unknown } => ({
      status: 200,
      data: { list: rows, count: String(rows.length), pages: 1, page: 1 },
    });

    async function rejection(promise: Promise<unknown>): Promise<ProductPublishRejectedException> {
      const error: unknown = await promise.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ProductPublishRejectedException);
      return error as ProductPublishRejectedException;
    }

    it('should refuse a create whose code another product holds, naming that product', async () => {
      const { adapter, post, get } = setup();
      post.mockRejectedValue(duplicate());
      get.mockResolvedValue(productsPage([{ product_id: '95', code: 'SKU-1' }]));

      const error = await rejection(adapter.publishProduct(command()));

      expect(get).toHaveBeenCalledWith('/products', {
        filters: JSON.stringify({ 'stock.code': 'SKU-1' }),
        limit: 50,
        page: 1,
      });
      expect(error.statusCode).toBe(400);
      expect(error.errors[0]?.code).toBe('shoper_duplicate_code');
      expect(error.errors[0]?.message).toContain('"SKU-1" (product 95)');
      expect(error.errors[0]?.message).toContain('was not created');
    });

    it('should refuse an update that would take the code of another product', async () => {
      const { adapter, put, get } = setup();
      put.mockRejectedValue(duplicate());
      get.mockResolvedValue(
        productsPage([
          { product_id: '130', code: 'SKU-1' },
          { product_id: '95', code: 'SKU-1' },
        ]),
      );

      const error = await rejection(adapter.publishProduct(command({ externalProductId: '130' })));

      expect(error.errors[0]?.code).toBe('shoper_duplicate_code');
      expect(error.errors[0]?.message).toContain('(product 95)');
      expect(error.errors[0]?.message).not.toContain('130');
    });

    it("should keep Shoper's own rejection when no other product holds the code", async () => {
      const { adapter, post, get } = setup();
      post.mockRejectedValue(duplicate());
      // An unhonoured filter answers unrelated products; they must not read as a collision.
      get.mockResolvedValue(productsPage([{ product_id: '7', code: 'OTHER' }]));

      const error = await rejection(adapter.publishProduct(command()));

      expect(error.errors[0]?.code).toBe('invalid_request');
    });

    it("should keep Shoper's own rejection when the code lookup itself fails", async () => {
      const { adapter, post, get } = setup();
      post.mockRejectedValue(duplicate());
      get.mockRejectedValue(new ShoperApiError(503));

      const error = await rejection(adapter.publishProduct(command()));

      expect(error.errors[0]?.code).toBe('invalid_request');
      expect(error.errors[0]?.message).toContain('już istnieje');
    });

    it('should not look anything up for a rejection of a product with no code', async () => {
      const { adapter, post, get } = setup();
      post.mockRejectedValue(duplicate());

      await rejection(adapter.publishProduct(command({ sku: undefined })));

      expect(get).not.toHaveBeenCalled();
    });
  });

  it('should declare the description grammar Shoper keeps, not the conservative default', () => {
    const { adapter } = setup();

    const format = adapter.getDescriptionFormat();

    expect(format.shape).toBe('html');
    expect(format.allowedTags).toEqual(expect.arrayContaining(['table', 'img', 'a', 'h3']));
    expect(format.allowedTags).not.toContain('script');
  });
});
