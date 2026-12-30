/**
 * PrestaShop WebService Client Tests
 *
 * Unit tests for PrestashopWebserviceClient. Tests HTTP requests, authentication,
 * retry logic, error handling, and response parsing.
 *
 * @module libs/integrations/prestashop/src/infrastructure/http/__tests__
 */
import { PrestashopWebserviceClient } from '../prestashop-webservice.client';
import { RateLimitAbortedError } from '@openlinker/shared/rate-limit';
import { isRequestNotSentError } from '@openlinker/shared/http';
import type {
  PrestashopConnectionConfig,
  PrestashopCredentials,
} from '@openlinker/integrations-prestashop';
import {
  PrestashopAuthenticationException,
  PrestashopResourceNotFoundException,
  PrestashopApiException,
  PrestashopAmbiguousWriteException,
  PrestashopPermissionDeniedException,
} from '@openlinker/integrations-prestashop';

// Mock fetch globally
global.fetch = jest.fn();

describe('PrestashopWebserviceClient', () => {
  let client: PrestashopWebserviceClient;
  let baseUrl: string;
  let credentials: PrestashopCredentials;
  let config: PrestashopConnectionConfig;

  beforeEach(() => {
    baseUrl = 'https://shop.example.com';
    credentials = {
      webserviceApiKey: 'test-api-key-12345',
    };
    config = {
      baseUrl: baseUrl,
      timeoutMs: 30000,
      pageSize: 100,
      langId: 1,
      responseFormat: 'auto',
    };

    client = new PrestashopWebserviceClient(baseUrl, credentials, config);
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('constructor', () => {
    it('should normalize baseUrl by removing trailing slash', () => {
      const clientWithSlash = new PrestashopWebserviceClient(
        'https://shop.example.com/',
        credentials,
        config
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access -- test mock: explicit any narrows the dynamic spy / fixture shape
      expect((clientWithSlash as any).baseUrl).toBe('https://shop.example.com');
    });

    it('should use default config values', () => {
      const minimalConfig: PrestashopConnectionConfig = {
        baseUrl: baseUrl,
      };
      const clientWithDefaults = new PrestashopWebserviceClient(
        baseUrl,
        credentials,
        minimalConfig
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access -- test mock: explicit any narrows the dynamic spy / fixture shape
      expect((clientWithDefaults as any).config.timeoutMs).toBe(30000);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access -- test mock: explicit any narrows the dynamic spy / fixture shape
      expect((clientWithDefaults as any).config.pageSize).toBe(100);
    });

    it('should override default config values', () => {
      const customConfig: PrestashopConnectionConfig = {
        baseUrl: baseUrl,
        timeoutMs: 60000,
        pageSize: 50,
        langId: 2,
      };
      const clientWithCustom = new PrestashopWebserviceClient(baseUrl, credentials, customConfig);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access -- test mock: explicit any narrows the dynamic spy / fixture shape
      expect((clientWithCustom as any).config.timeoutMs).toBe(60000);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access -- test mock: explicit any narrows the dynamic spy / fixture shape
      expect((clientWithCustom as any).config.pageSize).toBe(50);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access -- test mock: explicit any narrows the dynamic spy / fixture shape
      expect((clientWithCustom as any).config.langId).toBe(2);
    });
  });

  describe('getResource', () => {
    it('should fetch a single resource successfully', async () => {
      const mockResponse = {
        prestashop: {
          product: {
            id: '1',
            name: 'Test Product',
          },
        },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.getResource('products', '1');

      expect(global.fetch).toHaveBeenCalledWith(
        'https://shop.example.com/api/products/1',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- test mock: narrowing dynamic spy / fixture / response shape
        expect.objectContaining({
          method: 'GET',
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- test mock: narrowing dynamic spy / fixture / response shape
          headers: expect.objectContaining({
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- test mock: narrowing dynamic spy / fixture / response shape
            get: expect.any(Function),
          }),
        })
      );

      expect(result).toBeDefined();
    });

    it('should include Basic Auth header', async () => {
      const mockResponse = {
        prestashop: { product: { id: '1' } },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      await client.getResource('products', '1');

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const fetchCall = (global.fetch as jest.Mock).mock.calls[0];
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const headers = fetchCall[1].headers as Headers;

      expect(headers.get('Authorization')).toBe('Basic dGVzdC1hcGkta2V5LTEyMzQ1Og==');
      expect(headers.get('Output-Format')).toBe('JSON');
    });

    it('should throw PrestashopResourceNotFoundException for 404', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 404,
        headers: new Headers(),
        text: () => Promise.resolve('Not Found'),
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(client.getResource('products', '999')).rejects.toThrow(
        PrestashopResourceNotFoundException
      );
    });

    it('should throw PrestashopAuthenticationException for 401', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: new Headers(),
        text: () => Promise.resolve('Unauthorized'),
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(client.getResource('products', '1')).rejects.toThrow(
        PrestashopAuthenticationException
      );
    });

    it('should throw PrestashopApiException for 500', async () => {
      // Disable retries for error-handling tests
      const clientNoRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: { maxRetries: 0 },
      });

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
        text: () => Promise.resolve('Internal Server Error'),
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(clientNoRetry.getResource('products', '1')).rejects.toThrow(
        PrestashopApiException
      );
    });

    // Irregular -es plurals (`addresses` → `address`, `countries` → `country`)
    // must unwrap to the inner object. The old `slice(0, -1)` computed
    // `addresse` / `countrie`, which never matched, returning the envelope.
    it('should unwrap the addresses resource (irregular -es plural)', async () => {
      const mockResponse = {
        prestashop: {
          address: { id: '11', firstname: 'Jan', id_country: '14' },
        },
      };
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.getResource<{ id: string; firstname: string }>('addresses', '11');

      expect(result).toEqual({ id: '11', firstname: 'Jan', id_country: '14' });
    });

    it('should unwrap the countries resource (irregular -es plural)', async () => {
      const mockResponse = {
        prestashop: {
          country: { id: '14', iso_code: 'PL' },
        },
      };
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.getResource<{ iso_code: string }>('countries', '14');

      expect(result.iso_code).toBe('PL');
    });

    it('should still unwrap the regular products resource', async () => {
      const mockResponse = {
        prestashop: { product: { id: '1', name: 'Test Product' } },
      };
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.getResource<{ id: string; name: string }>('products', '1');

      expect(result).toEqual({ id: '1', name: 'Test Product' });
    });

    // ADR-077: a single-product read asks PrestaShop for its own gross price
    // through the WebService virtual price fields.
    it('should append the virtual price-field parameters when priceFields are given', async () => {
      const mockResponse = {
        prestashop: { product: { id: '1', price: '100.000000', ol_gross: '123.000000' } },
      };
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.getResource<{ ol_gross: string }>('products', '1', {
        priceFields: [{ name: 'ol_gross', countryId: 14, useTax: true, productAttribute: 0 }],
      });

      const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://shop.example.com/api/products/1' +
          '?price[ol_gross][use_tax]=1' +
          '&price[ol_gross][country]=14' +
          '&price[ol_gross][use_reduction]=0' +
          '&price[ol_gross][product_attribute]=0'
      );
      expect(result.ol_gross).toBe('123.000000');
    });

    it('should leave the URL unchanged when the options carry no price fields', async () => {
      const mockResponse = { prestashop: { product: { id: '1' } } };
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      await client.getResource('products', '1', { priceFields: [] });

      const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
      expect(fetchMock.mock.calls[0][0]).toBe('https://shop.example.com/api/products/1');
    });

    it('should refuse to send a request when a price field name is not a bare identifier', async () => {
      await expect(
        client.getResource('products', '1', {
          priceFields: [{ name: 'ol_gross]&x=[1', countryId: 14, useTax: true }],
        })
      ).rejects.toThrow('Invalid PrestaShop filter key');
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('listResources', () => {
    it('should list resources successfully', async () => {
      const mockResponse = {
        prestashop: {
          products: {
            product: [
              { id: '1', name: 'Product 1' },
              { id: '2', name: 'Product 2' },
            ],
          },
        },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.listResources('products');

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('https://shop.example.com/api/products'),
        expect.any(Object)
      );

      expect(Array.isArray(result)).toBe(true);
    });

    it('should read order_slip rows from the plural key the shop answers under (#4624 E7)', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () =>
          Promise.resolve(
            JSON.stringify({ order_slips: [{ id: 2, id_order: 8, amount: '49.000000' }] })
          ),
      });

      const result = await client.listResources<{ id: number }>('order_slip');

      expect(result).toEqual([{ id: 2, id_order: 8, amount: '49.000000' }]);
    });

    it('should include pagination parameters', async () => {
      const mockResponse = {
        prestashop: { products: { product: [] } },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      await client.listResources('products', undefined, 50, 100);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const fetchCall = (global.fetch as jest.Mock).mock.calls[0];
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const url = fetchCall[0] as string;

      // PrestaShop paging syntax is `limit=[offset,]count` — offset=100, count=50.
      // A standalone `offset=` param is silently ignored by PrestaShop (#851).
      expect(url).toContain('limit=100,50');
      expect(url).not.toContain('offset=');
    });

    it('should use default page size when limit not provided', async () => {
      const mockResponse = {
        prestashop: { products: { product: [] } },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      await client.listResources('products');

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const fetchCall = (global.fetch as jest.Mock).mock.calls[0];
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const url = fetchCall[0] as string;

      expect(url).toContain('limit=100'); // Default page size
    });

    it('should walk every page when paginated by offset and terminate (#851 regression)', async () => {
      // Emulate PrestaShop's real `limit=[offset,]count` semantics: a comma value
      // means [offset, count]; a bare value means count from offset 0. Crucially,
      // there is NO `offset=` parameter — under the pre-fix builder the URL carried
      // `limit=2&offset=2`, this fake would parse `limit=2` (offset 0) and return the
      // same first page forever, so the walk below would never see a short page and
      // would spin to its guard, collecting only the first page's IDs.
      const catalog = ['101', '102', '103', '104', '105'];
      const pageSize = 2;

      (global.fetch as jest.Mock).mockImplementation((url: string) => {
        const query = url.split('?')[1] ?? '';
        const limitParam =
          query
            .split('&')
            .find((p) => p.startsWith('limit='))
            ?.slice('limit='.length) ?? '';
        let offset = 0;
        let count = catalog.length;
        if (limitParam.includes(',')) {
          const [rawOffset, rawCount] = limitParam.split(',');
          offset = Number(rawOffset);
          count = Number(rawCount);
        } else if (limitParam.length > 0) {
          count = Number(limitParam);
        }
        const slice = catalog.slice(offset, offset + count);
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: () =>
            Promise.resolve(
              JSON.stringify({
                prestashop: { products: { product: slice.map((id) => ({ id })) } },
              })
            ),
        });
      });

      // Mirror MasterProductSyncAllHandler.collectExternalIds with a generous guard.
      const MAX_PAGES = 50;
      const collected: string[] = [];
      let offset = 0;
      let pages = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        pages++;
        const batch = await client.listResources<{ id: string }>(
          'products',
          { display: '[id]' },
          pageSize,
          offset
        );
        if (batch.length === 0) break;
        collected.push(...batch.map((r) => String(r.id)));
        if (batch.length < pageSize) break;
        offset += batch.length;
      }

      // Terminated naturally on the short final page (3 = 2 + 2 + 1), not on the guard.
      expect(pages).toBe(3);
      expect(collected).toEqual(catalog);

      // Page 2 must request the offset slice via the comma form, never `offset=`.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const secondUrl = (global.fetch as jest.Mock).mock.calls[1][0] as string;
      expect(secondUrl).toContain('limit=2,2');
      expect(secondUrl).not.toContain('offset=');
    });

    it('should normalize collection response to array', async () => {
      const mockResponse = {
        prestashop: {
          products: {
            product: [{ id: '1' }],
          },
        },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.listResources('products');

      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBe(1);
      expect(result[0]).toHaveProperty('id', '1');
    });

    it('should handle single item in collection', async () => {
      const mockResponse = {
        prestashop: {
          products: {
            product: { id: '1', name: 'Single Product' }, // Single object, not array
          },
        },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.listResources('products');

      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBe(1);
      expect(result[0]).toHaveProperty('id', '1');
      expect(result[0]).toHaveProperty('name', 'Single Product');
    });
  });

  describe('updateResource', () => {
    it('should issue a PUT to /{resource}/{id} with an XML-wrapped body', async () => {
      const mockResponse = {
        prestashop: {
          order_carrier: {
            id: '5001',
            id_order: '999',
            id_carrier: '1',
            shipping_cost_tax_excl: '10.95',
            shipping_cost_tax_incl: '10.95',
          },
        },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        // Body is JSON — content-type must match so the response parser
        // doesn't try to parse it as XML (PS WS happily returns either).
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      const result = await client.updateResource('order_carriers', '5001', {
        id: '5001',
        id_order: '999',
        id_carrier: '1',
        shipping_cost_tax_excl: '10.95',
        shipping_cost_tax_incl: '10.95',
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const fetchCall = (global.fetch as jest.Mock).mock.calls[0];
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const url = fetchCall[0] as string;
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const init = fetchCall[1] as RequestInit;
      const headers = init.headers as Headers;

      expect(url).toBe('https://shop.example.com/api/order_carriers/5001');
      expect(init.method).toBe('PUT');
      expect(headers.get('Content-Type')).toBe('application/xml');
      expect(headers.get('Authorization')).toBe('Basic dGVzdC1hcGkta2V5LTEyMzQ1Og==');
      // Body wraps the data under the singular resource key with the
      // `<prestashop>` envelope, identical to createResource's POST shape.
      const body = init.body as string;
      expect(body).toContain('<prestashop>');
      expect(body).toContain('<order_carrier>');
      expect(body).toContain('<shipping_cost_tax_excl>10.95</shipping_cost_tax_excl>');
      expect(body).toContain('<shipping_cost_tax_incl>10.95</shipping_cost_tax_incl>');

      expect(result).toMatchObject({ id: '5001', id_order: '999' });
    });

    it('should bubble PrestashopApiException on non-2xx', async () => {
      const clientNoRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: { maxRetries: 0 },
      });

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 400,
        headers: new Headers(),
        text: () => Promise.resolve('Bad Request'),
      });

      await expect(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
        clientNoRetry.updateResource('order_carriers', '5001', { id: '5001' })
      ).rejects.toThrow(PrestashopApiException);
    });
  });

  describe('write options — sendmail (#858)', () => {
    const mockOk = (): void => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () =>
          Promise.resolve(JSON.stringify({ prestashop: { order_history: { id: '77' } } })),
      });
    };
    const lastUrl = (): string =>
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- test mock: dynamic spy
      String((global.fetch as jest.Mock).mock.calls[0][0]);

    it('should append ?sendmail=1 (and singularize order_histories) when sendEmail is true', async () => {
      mockOk();

      await client.createResource(
        'order_histories',
        { id_order: '999', id_order_state: 4 },
        { sendEmail: true }
      );

      expect(lastUrl()).toBe('https://shop.example.com/api/order_histories?sendmail=1');
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- test mock: dynamic spy
      const init = (global.fetch as jest.Mock).mock.calls[0][1] as RequestInit;
      expect(init.method).toBe('POST');
      // Irregular plural: order_histories → <order_history> envelope.
      expect(init.body as string).toContain('<order_history>');
    });

    it('should NOT append sendmail when the option is absent (no always-append regression)', async () => {
      mockOk();

      await client.createResource('order_histories', { id_order: '999', id_order_state: 4 });

      expect(lastUrl()).toBe('https://shop.example.com/api/order_histories');
      expect(lastUrl()).not.toContain('sendmail');
    });
  });

  describe('retry logic', () => {
    it('should retry on server errors (5xx)', async () => {
      const mockResponse = {
        prestashop: { products: { product: [] } },
      };

      // First two attempts fail with 500, third succeeds
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          headers: new Headers(),
          text: () => Promise.resolve('Server Error'),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          headers: new Headers(),
          text: () => Promise.resolve('Server Error'),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: () => Promise.resolve(JSON.stringify(mockResponse)),
        });

      // Use real timers with zero delay to avoid hanging
      jest.useRealTimers();

      const clientWithFastRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: {
          maxRetries: 2, // 2 retries = 3 total attempts
          initialDelayMs: 0, // Zero delay - instant retry for test
          maxDelayMs: 1000,
          backoffMultiplier: 2,
        },
      });

      try {
        const result = await clientWithFastRetry.listResources('products');

        expect(global.fetch).toHaveBeenCalledTimes(3);
        expect(Array.isArray(result)).toBe(true);
      } finally {
        // Restore fake timers
        jest.useFakeTimers();
      }
    });

    it('should not retry on client errors (4xx)', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 400,
        headers: new Headers(),
        text: () => Promise.resolve('Bad Request'),
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(client.listResources('products')).rejects.toThrow(PrestashopApiException);

      expect(global.fetch).toHaveBeenCalledTimes(1); // No retry
    });

    it('should retry on 429 (rate limit)', async () => {
      const mockResponse = {
        prestashop: { products: { product: [] } },
      };

      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers(),
          text: () => Promise.resolve('Too Many Requests'),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: () => Promise.resolve(JSON.stringify(mockResponse)),
        });

      // Use real timers with zero delay to avoid hanging
      jest.useRealTimers();

      const clientWithFastRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: {
          maxRetries: 1,
          initialDelayMs: 0, // Zero delay - instant retry for test
          maxDelayMs: 1000,
          backoffMultiplier: 2,
        },
      });

      try {
        await clientWithFastRetry.listResources('products');

        expect(global.fetch).toHaveBeenCalledTimes(2);
      } finally {
        // Restore fake timers
        jest.useFakeTimers();
      }
    });

    it('should not retry on authentication errors', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: new Headers(),
        text: () => Promise.resolve('Unauthorized'),
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(client.listResources('products')).rejects.toThrow(
        PrestashopAuthenticationException
      );

      expect(global.fetch).toHaveBeenCalledTimes(1); // No retry
    });

    it('should not retry on not found errors', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 404,
        headers: new Headers(),
        text: () => Promise.resolve('Not Found'),
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(client.getResource('products', '999')).rejects.toThrow(
        PrestashopResourceNotFoundException
      );

      expect(global.fetch).toHaveBeenCalledTimes(1); // No retry
    });

    it('should retry on server errors', async () => {
      const mockResponse = {
        prestashop: { products: { product: [] } },
      };

      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          headers: new Headers(),
          text: () => Promise.resolve('Server Error'),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: () => Promise.resolve(JSON.stringify(mockResponse)),
        });

      // Use real timers with zero delay to avoid hanging
      jest.useRealTimers();

      const clientWithFastRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: {
          maxRetries: 1, // Only 1 retry for faster test
          initialDelayMs: 0, // Zero delay - instant retry for test
          maxDelayMs: 1000,
          backoffMultiplier: 2,
        },
      });

      try {
        const result = await clientWithFastRetry.listResources('products');

        // Verify the result and that retry happened
        expect(result).toBeDefined();
        expect(global.fetch).toHaveBeenCalledTimes(2); // Initial + retry
      } finally {
        // Restore fake timers
        jest.useFakeTimers();
      }
    });

    describe('non-idempotent POST (createResource) retry gating (#3469 — guards duplicate rows)', () => {
      it('should pass a rate-limit wait error through unchanged when a create never left the queue', async () => {
        const notSent = new RateLimitAbortedError();
        (global.fetch as jest.Mock).mockRejectedValue(notSent);

        await expect(client.createResource('customers', { email: 'a@b.com' })).rejects.toBe(notSent);
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      it('should NOT retry an ambiguous 5xx on createResource (exactly one request)', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
          ok: false,
          status: 500,
          headers: new Headers(),
          text: () => Promise.resolve('Server Error'),
        });

        const error = await client
          .createResource('customers', { email: 'a@b.com' })
          .then(() => null)
          .catch((e: unknown) => e);

        // #3469 IMPORTANT-1 review: raised as the distinguishable
        // PrestashopAmbiguousWriteException (a subclass of
        // PrestashopApiException, so every existing `instanceof
        // PrestashopApiException` consumer still matches it) —
        // PrestashopRetryClassifierAdapter keys on this type so a job-level
        // retry does not re-send the same POST.
        expect(error).toBeInstanceOf(PrestashopApiException);
        expect(error).toBeInstanceOf(PrestashopAmbiguousWriteException);
        expect(error).toMatchObject({ statusCode: 500 });
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      it('should NOT retry a network error on createResource (exactly one request)', async () => {
        (global.fetch as jest.Mock).mockRejectedValue(new Error('ECONNRESET'));

        const error = await client
          .createResource('customers', { email: 'a@b.com' })
          .then(() => null)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(PrestashopAmbiguousWriteException);
        expect((error as PrestashopAmbiguousWriteException).statusCode).toBeUndefined();
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      describe('request-not-sent mark (#4041)', () => {
        const refused = (): TypeError =>
          new TypeError('fetch failed', {
            cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
          });
        const reset = (): TypeError =>
          new TypeError('fetch failed', {
            cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
          });

        it('should mark a createResource refused before send', async () => {
          (global.fetch as jest.Mock).mockRejectedValue(refused());
          const error = await client
            .createResource('customers', { email: 'a@b.com' })
            .then(() => null)
            .catch((e: unknown) => e);
          expect(error).toBeInstanceOf(PrestashopAmbiguousWriteException);
          expect(isRequestNotSentError(error)).toBe(true);
        });

        it('should NOT mark a reset, a bare fetch failed or a timeout-style failure', async () => {
          for (const failure of [reset(), new TypeError('fetch failed')]) {
            (global.fetch as jest.Mock).mockReset();
            (global.fetch as jest.Mock).mockRejectedValue(failure);
            const error = await client
              .createResource('customers', { email: 'a@b.com' })
              .then(() => null)
              .catch((e: unknown) => e);
            expect(isRequestNotSentError(error)).toBe(false);
          }
        });

        it('should mark an updateResource only when every retry was refused', async () => {
          jest.useRealTimers();
          const fast = new PrestashopWebserviceClient(baseUrl, credentials, config, {
            retryConfig: { maxRetries: 2, initialDelayMs: 0, maxDelayMs: 1, backoffMultiplier: 1 },
          });
          try {
            (global.fetch as jest.Mock).mockReset();
            (global.fetch as jest.Mock).mockRejectedValue(refused());
            const allRefused = await fast
              .updateResource('stock_availables', '1', { id: '1' })
              .then(() => null)
              .catch((e: unknown) => e);
            expect(global.fetch).toHaveBeenCalledTimes(3);
            expect(isRequestNotSentError(allRefused)).toBe(true);

            (global.fetch as jest.Mock).mockReset();
            (global.fetch as jest.Mock)
              .mockRejectedValueOnce(reset())
              .mockRejectedValueOnce(refused())
              .mockRejectedValueOnce(refused());
            const mixed = await fast
              .updateResource('stock_availables', '1', { id: '1' })
              .then(() => null)
              .catch((e: unknown) => e);
            expect(isRequestNotSentError(mixed)).toBe(false);
          } finally {
            jest.useFakeTimers();
          }
        });
      });

      it('should still retry a 429 on createResource (the shop never processed the request)', async () => {
        const mockResponse = { prestashop: { customer: { id: '1' } } };
        (global.fetch as jest.Mock)
          .mockResolvedValueOnce({
            ok: false,
            status: 429,
            headers: new Headers(),
            text: () => Promise.resolve('Too Many Requests'),
          })
          .mockResolvedValueOnce({
            ok: true,
            status: 201,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: () => Promise.resolve(JSON.stringify(mockResponse)),
          });

        jest.useRealTimers();
        const clientWithFastRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
          retryConfig: { maxRetries: 1, initialDelayMs: 0, maxDelayMs: 1000, backoffMultiplier: 2 },
        });
        try {
          await clientWithFastRetry.createResource('customers', { email: 'a@b.com' });
          expect(global.fetch).toHaveBeenCalledTimes(2);
        } finally {
          jest.useFakeTimers();
        }
      });

      it('should retry an ambiguous 5xx on createResource when the caller opts in via idempotent: true', async () => {
        const mockResponse = { prestashop: { customer: { id: '1' } } };
        (global.fetch as jest.Mock)
          .mockResolvedValueOnce({
            ok: false,
            status: 500,
            headers: new Headers(),
            text: () => Promise.resolve('Server Error'),
          })
          .mockResolvedValueOnce({
            ok: true,
            status: 201,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: () => Promise.resolve(JSON.stringify(mockResponse)),
          });

        jest.useRealTimers();
        const clientWithFastRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
          retryConfig: { maxRetries: 1, initialDelayMs: 0, maxDelayMs: 1000, backoffMultiplier: 2 },
        });
        try {
          await clientWithFastRetry.createResource(
            'customers',
            { email: 'a@b.com' },
            { idempotent: true }
          );
          expect(global.fetch).toHaveBeenCalledTimes(2);
        } finally {
          jest.useFakeTimers();
        }
      });

      it('should still retry an ambiguous 5xx on updateResource (PUT is idempotent by HTTP semantics)', async () => {
        const mockResponse = { prestashop: { customer: { id: '1' } } };
        (global.fetch as jest.Mock)
          .mockResolvedValueOnce({
            ok: false,
            status: 500,
            headers: new Headers(),
            text: () => Promise.resolve('Server Error'),
          })
          .mockResolvedValueOnce({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: () => Promise.resolve(JSON.stringify(mockResponse)),
          });

        jest.useRealTimers();
        const clientWithFastRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
          retryConfig: { maxRetries: 1, initialDelayMs: 0, maxDelayMs: 1000, backoffMultiplier: 2 },
        });
        try {
          await clientWithFastRetry.updateResource('customers', '1', { id: '1' });
          expect(global.fetch).toHaveBeenCalledTimes(2);
        } finally {
          jest.useFakeTimers();
        }
      });
    });
  });

  describe('timeout handling', () => {
    it('should abort request after timeout', async () => {
      // Disable retries for timeout test
      const clientWithShortTimeout = new PrestashopWebserviceClient(
        baseUrl,
        credentials,
        {
          ...config,
          timeoutMs: 50,
        },
        {
          retryConfig: { maxRetries: 0 },
        }
      );

      // Simulate timeout by immediately rejecting with AbortError
      (global.fetch as jest.Mock).mockImplementationOnce((_url: string, _options?: unknown) => {
        // Create an AbortError
        const abortError = new Error('The operation was aborted');
        abortError.name = 'AbortError';
        return Promise.reject(abortError);
      });

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(clientWithShortTimeout.listResources('products')).rejects.toThrow(
        PrestashopApiException
      );
    });
  });

  describe('error handling', () => {
    it('should handle network errors', async () => {
      // Disable retries for error-handling tests
      const clientNoRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: { maxRetries: 0 },
      });

      (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('Network error'));

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- test mock: narrowing dynamic spy / fixture / response shape
      await expect(clientNoRetry.listResources('products')).rejects.toThrow(PrestashopApiException);
    });

    it('should include status code in error for 5xx', async () => {
      // Disable retries for error-handling tests
      const clientNoRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: { maxRetries: 0 },
      });

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: new Headers(),
        text: () => Promise.resolve('Service Unavailable'),
      });

      try {
        await clientNoRetry.getResource('products', '1');
        fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(PrestashopApiException);
        if (error instanceof PrestashopApiException) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- test mock: narrowing dynamic spy / fixture / response shape
          const apiError = error;
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
          expect(apiError.statusCode).toBe(503);
        }
      }
    });

    it('should carry the full error body on the exception (#416)', async () => {
      // Pre-#416 the client truncated `responseBody` to 500 chars before
      // attaching it to the exception. That made it impossible for callers
      // to inspect the full upstream payload. Post-#416 the exception
      // carries the FULL body (matches Allegro #409); only log lines are
      // subject to the operator-tunable `OL_LOG_BODY_MAX_BYTES` cap.

      // Disable retries for error-handling tests
      const clientNoRetry = new PrestashopWebserviceClient(baseUrl, credentials, config, {
        retryConfig: { maxRetries: 0 },
      });

      const longErrorBody = 'x'.repeat(1000);
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
        text: () => Promise.resolve(longErrorBody),
      });

      try {
        await clientNoRetry.getResource('products', '1');
        fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(PrestashopApiException);
        if (error instanceof PrestashopApiException) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- test mock: narrowing dynamic spy / fixture / response shape
          const apiError = error;
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
          expect(apiError.responseBody).toBe(longErrorBody);
        }
      }
    });
  });

  describe('response format', () => {
    it('should prefer JSON format', async () => {
      const mockResponse = {
        prestashop: { product: { id: '1' } },
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(mockResponse)),
      });

      await client.getResource('products', '1');

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const fetchCall = (global.fetch as jest.Mock).mock.calls[0];
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- test mock: narrowing dynamic spy / fixture / response shape
      const headers = fetchCall[1].headers as Headers;

      expect(headers.get('Output-Format')).toBe('JSON');
    });

    it('should handle XML response when JSON not available', async () => {
      const xmlResponse = `<?xml version="1.0"?>
        <prestashop>
          <product id="1">
            <name>Test Product</name>
          </product>
        </prestashop>`;

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/xml' }),
        text: () => Promise.resolve(xmlResponse),
      });

      const result = await client.getResource('products', '1');

      expect(result).toBeDefined();
    });
  });

  describe('uploadImage', () => {
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff]); // minimal JPEG header bytes
    const mimeType = 'image/jpeg';
    const resourcePath = 'images/products/42';

    function mockUploadOk(responseBody: unknown): void {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: () => Promise.resolve(JSON.stringify(responseBody)),
      });
    }

    it('should POST to the correct URL for the resource path', async () => {
      mockUploadOk({ prestashop: { image: { id: '7' } } });

      await client.uploadImage(resourcePath, imageBytes, mimeType);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- test mock: dynamic spy
      const url = (global.fetch as jest.Mock).mock.calls[0][0] as string;
      expect(url).toBe('https://shop.example.com/api/images/products/42');
    });

    it('should use POST method with Authorization and Output-Format headers', async () => {
      mockUploadOk({ prestashop: { image: { id: '7' } } });

      await client.uploadImage(resourcePath, imageBytes, mimeType);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- test mock: dynamic spy
      const init = (global.fetch as jest.Mock).mock.calls[0][1] as RequestInit;
      const headers = init.headers as Headers;
      expect(init.method).toBe('POST');
      expect(headers.get('Authorization')).toBe('Basic dGVzdC1hcGkta2V5LTEyMzQ1Og==');
      // Asked for JSON, the shop answers with the bytes of the photo.
      expect(headers.get('Output-Format')).toBe('XML');
      // Content-Type must NOT be set manually — fetch sets the multipart boundary automatically.
      expect(headers.get('Content-Type')).toBeNull();
    });

    it('should send a FormData body containing the image field', async () => {
      mockUploadOk({ prestashop: { image: { id: '7' } } });

      await client.uploadImage(resourcePath, imageBytes, mimeType, 'photo.jpg');

      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- test mock: dynamic spy
      const init = (global.fetch as jest.Mock).mock.calls[0][1] as RequestInit;
      expect(init.body).toBeInstanceOf(FormData);
      const form = init.body as FormData;
      expect(form.get('image')).toBeTruthy();
    });

    it('should read the image id from the answer of a real shop (#4733)', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/xml;charset=utf-8' }),
        text: () =>
          Promise.resolve(`<?xml version="1.0" encoding="UTF-8"?>
<prestashop xmlns:xlink="http://www.w3.org/1999/xlink">
<image>
  <id><![CDATA[41]]></id>
  <id_product><![CDATA[62]]></id_product>
  <position><![CDATA[1]]></position>
  <cover><![CDATA[1]]></cover>
  <legend><language id="1" xlink:href="https://shop.example.com/api/languages/1"><![CDATA[]]></language></legend>
</image>
<content encode="base64"><![CDATA[/9j/4AAQSkZJRgABAQEAYABgAAD]]></content>
</prestashop>`),
      });

      expect(await client.uploadImage(resourcePath, imageBytes, mimeType)).toEqual({ id: '41' });
    });

    it('should return image id from the nested `prestashop.image` response shape', async () => {
      mockUploadOk({ prestashop: { image: { id: '99' } } });

      const result = await client.uploadImage(resourcePath, imageBytes, mimeType);

      expect(result).toEqual({ id: '99' });
    });

    it('should return image id from the flat `image` response shape', async () => {
      // PS may omit the outer `prestashop` wrapper in some API versions.
      mockUploadOk({ image: { id: '55' } });

      const result = await client.uploadImage(resourcePath, imageBytes, mimeType);

      expect(result).toEqual({ id: '55' });
    });

    it('should return image id from the XML-parsed attribute shape (`@_id`)', async () => {
      // fast-xml-parser represents XML attributes as `@_key`; the images endpoint
      // may respond with XML even when `Output-Format: JSON` is requested on some PS versions.
      mockUploadOk({ prestashop: { image: { '@_id': '33' } } });

      const result = await client.uploadImage(resourcePath, imageBytes, mimeType);

      expect(result).toEqual({ id: '33' });
    });

    it('should throw PrestashopAuthenticationException on 401', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: new Headers(),
        text: () => Promise.resolve('Unauthorized'),
      });

      await expect(client.uploadImage(resourcePath, imageBytes, mimeType)).rejects.toThrow(
        PrestashopAuthenticationException
      );
    });

    it('should throw PrestashopApiException on 5xx and NOT retry', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
        text: () => Promise.resolve('Internal Server Error'),
      });

      await expect(client.uploadImage(resourcePath, imageBytes, mimeType)).rejects.toThrow(
        PrestashopApiException
      );
      // uploadImage uses its own fetch, not requestWithRetry — one attempt only.
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('should throw PrestashopApiException with timeout message on AbortError', async () => {
      const abortError = new Error('The operation was aborted');
      abortError.name = 'AbortError';
      (global.fetch as jest.Mock).mockRejectedValueOnce(abortError);

      await expect(client.uploadImage(resourcePath, imageBytes, mimeType)).rejects.toMatchObject({
        constructor: PrestashopApiException,
        message: expect.stringContaining('timeout'),
      });
    });

    it('should throw PrestashopApiException wrapping a network error', async () => {
      (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('ECONNREFUSED'));

      await expect(client.uploadImage(resourcePath, imageBytes, mimeType)).rejects.toMatchObject({
        constructor: PrestashopApiException,
        message: expect.stringContaining('Network error'),
      });
    });

    it('should throw PrestashopApiException when the response contains no image id', async () => {
      // PS returned an unexpected shape — guard against silent `undefined` id.
      mockUploadOk({ prestashop: { product: { id: '1' } } });

      await expect(client.uploadImage(resourcePath, imageBytes, mimeType)).rejects.toThrow(
        PrestashopApiException
      );
    });
  });

  // #4459: a key that works but may not use a resource is not a bad key.
  describe('permission errors and the webservice root', () => {
    const respond = (status: number, body: string): void => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: status < 400,
        status,
        headers: new Headers(),
        text: () => Promise.resolve(body),
      });
    };

    it('should raise a permission error naming the resource when the body carries code 26', async () => {
      respond(401, '{"errors":[{"code":26,"message":"No permission for this resource"}]}');

      const error: unknown = await client
        .listResources('customer_threads')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(PrestashopPermissionDeniedException);
      expect(error).not.toBeInstanceOf(PrestashopAuthenticationException);
      expect((error as PrestashopPermissionDeniedException).resource).toBe('customer_threads');
      expect((error as PrestashopPermissionDeniedException).method).toBe('GET');
      expect((error as Error).message).toContain(
        'Missing permission: customer_threads (customer_threads:GET)'
      );
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('should read code 26 from an XML error body too', async () => {
      respond(
        401,
        '<prestashop><errors><error><code><![CDATA[26]]></code></error></errors></prestashop>'
      );

      await expect(client.getResource('orders', '1')).rejects.toThrow(
        PrestashopPermissionDeniedException
      );
    });

    it('should keep raising an authentication error when the body carries a bad-key code', async () => {
      respond(401, '{"errors":[{"code":20,"message":"Invalid authentication key"}]}');

      await expect(client.listResources('products')).rejects.toThrow(
        PrestashopAuthenticationException
      );
    });

    it('should list each granted resource with its method flags when the root is read', async () => {
      respond(
        200,
        '<?xml version="1.0"?><prestashop><api shopName="S">' +
          '<products get="true" put="false" post="true" patch="false" delete="false" head="true"/>' +
          '<orders get="true" put="false" post="false" patch="false" delete="false" head="true">' +
          '<description>Orders</description></orders>' +
          '</api></prestashop>'
      );

      const granted = await client.listPermittedResources();

      expect(granted.products).toEqual({
        get: true,
        put: false,
        post: true,
        patch: false,
        delete: false,
        head: true,
      });
      expect(granted.orders?.get).toBe(true);
      expect(Object.keys(granted)).toEqual(['products', 'orders']);
      const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://shop.example.com/api/?output_format=XML');
      expect(new Headers(init.headers).get('Output-Format')).toBe('XML');
    });

    it('should report no resources when the key is granted nothing', async () => {
      respond(200, '<prestashop><api shopName="S"></api></prestashop>');

      await expect(client.listPermittedResources()).resolves.toEqual({});
    });

    it('should fail when the root does not answer as a PrestaShop webservice', async () => {
      respond(200, '<html><body>Shop</body></html>');

      await expect(client.listPermittedResources()).rejects.toThrow(PrestashopApiException);
    });
  });
});
