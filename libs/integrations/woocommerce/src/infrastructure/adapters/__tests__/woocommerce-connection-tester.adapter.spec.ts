/**
 * WooCommerce Connection Tester Adapter — unit tests
 *
 * Stubs `WooCommerceHttpClient.get` via `global.fetch` to verify that
 * the tester maps HTTP responses to the correct `ConnectionTestResult`
 * shape, including the right success flag, status code, and human-readable
 * message for each response branch.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters/__tests__
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { WooCommerceConnectionTesterAdapter } from '../woocommerce-connection-tester.adapter';

const SITE_URL = 'https://myshop.com';

// SECURITY WARNING: These are test fixtures only, never use hardcoded credentials in production.
// Use environment variables or secure credential storage instead.
const CONSUMER_KEY = 'ck_abc123';
const CONSUMER_SECRET = 'cs_xyz789';

function makeConnection(siteUrl: string = SITE_URL, enabledCapabilities?: string[]): Connection {
  return {
    id: 'conn-1',
    credentialsRef: 'ref-1',
    config: { siteUrl },
    enabledCapabilities,
  } as unknown as Connection;
}

/** Answers each endpoint group from `refusals` (path -> status + body), 200 otherwise. */
function stubFetchByPath(refusals: Record<string, { status: number; body: unknown }>): jest.SpyInstance {
  return jest.spyOn(global, 'fetch').mockImplementation((input) => {
    const url = String(input);
    const path = url.slice(url.indexOf('/wc/v3/') + '/wc/v3/'.length).split('?')[0];
    const refusal = refusals[path];
    const status = refusal?.status ?? 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(refusal?.body ?? []),
    } as Response);
  });
}

const CANNOT_VIEW = { status: 403, body: { code: 'woocommerce_rest_cannot_view', message: 'Sorry, you cannot list resources.' } };

function makeCredentialsResolver(): jest.Mocked<CredentialsResolverPort> {
  return {
    get: jest.fn().mockResolvedValue({
      consumerKey: CONSUMER_KEY,
      consumerSecret: CONSUMER_SECRET,
    }),
  } as unknown as jest.Mocked<CredentialsResolverPort>;
}

function stubFetch(status: number, ok = status >= 200 && status < 300): void {
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok,
    status,
    json: () => Promise.resolve([]),
  } as Response);
}

// `http.forConnection(...)` hands back a fetchImpl that delegates to
// `global.fetch` — whatever `stubFetch` spies on — so the
// connection-bound-transport seam (#1810) doesn't disturb this spec's
// existing fetch-stub assertions.
const http: jest.Mocked<HttpTransportFactoryPort> = {
  forConnection: jest
    .fn()
    .mockReturnValue(
      (...args: Parameters<typeof fetch>): ReturnType<typeof fetch> => global.fetch(...args),
    ),
  evict: jest.fn(),
};

describe('WooCommerceConnectionTesterAdapter', () => {
  const adapter = new WooCommerceConnectionTesterAdapter(http);

  it('should return success when products endpoint responds 200', async () => {
    stubFetch(200);
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(result.success).toBe(true);
    // status is not set on success — we don't have access to the raw response status
    expect(result.status).toBeUndefined();
  });

  it('should return success when siteUrl has a trailing slash', async () => {
    stubFetch(200);
    const result = await adapter.test(
      makeConnection(`${SITE_URL}/`),
      makeCredentialsResolver(),
    );
    expect(result.success).toBe(true);
    // Verify the request URL was normalised (no double slash)
    const [url] = (global.fetch as jest.Mock).mock.calls[0] as [string, ...unknown[]];
    expect(url).toContain(`${SITE_URL}/wp-json`);
    expect(url).not.toContain('//wp-json');
  });

  it('should return failure with auth message when response is 401', async () => {
    stubFetch(401);
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(result.success).toBe(false);
    expect(result.status).toBe(401);
    expect(result.message).toContain('authentication failed');
  });

  it('should return failure with auth message when response is 403', async () => {
    stubFetch(403);
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(result.success).toBe(false);
    expect(result.status).toBe(403);
    expect(result.message).toContain('authentication failed');
  });

  it('should return failure with REST API not found message when response is 404', async () => {
    stubFetch(404);
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(result.success).toBe(false);
    expect(result.status).toBe(404);
    expect(result.message).toContain('REST API not found');
  });

  it('should return failure with unexpected error message when response is 500', async () => {
    stubFetch(500);
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(result.success).toBe(false);
    expect(result.status).toBe(500);
    expect(result.message).toContain('unexpected error');
    expect(result.message).toContain('500');
  });

  it('should return failure when fetch throws a network error', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(result.success).toBe(false);
    expect(result.message).toContain('ECONNREFUSED');
  });

  it('should return a timeout message when fetch is aborted by the request timeout', async () => {
    const abortError = new DOMException('The operation was aborted.', 'AbortError');
    jest.spyOn(global, 'fetch').mockRejectedValue(abortError);
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(result.success).toBe(false);
    expect(result.status).toBeUndefined();
    expect(result.message).toContain('timed out');
  });

  it('should return failure when connection config is missing siteUrl', async () => {
    const connection = { id: 'conn-1', credentialsRef: 'ref-1', config: {} } as unknown as Connection;
    const result = await adapter.test(connection, makeCredentialsResolver());
    expect(result.success).toBe(false);
    expect(result.message).toContain('siteUrl');
  });

  describe('permissions (#4459)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('should succeed and probe every endpoint group when all are granted', async () => {
      const spy = stubFetchByPath({});
      const result = await adapter.test(makeConnection(), makeCredentialsResolver());
      expect(result.success).toBe(true);
      expect(result.permissions?.missing).toEqual([]);
      expect(result.permissions?.unchecked).toEqual([{ kind: 'write-access', label: 'Odczyt/Zapis' }]);
      expect(spy).toHaveBeenCalledTimes(10);
      for (const [, init] of spy.mock.calls as [string, RequestInit][]) {
        expect(init.method).toBe('GET');
      }
    });

    it('should fail with missing-permissions naming each refused group when some are refused', async () => {
      stubFetchByPath({
        orders: CANNOT_VIEW,
        customers: {
          status: 401,
          body: {
            code: 'woocommerce_rest_authentication_error',
            message: 'The API key provided does not have read permissions.',
          },
        },
      });
      const result = await adapter.test(
        makeConnection(SITE_URL, ['OrderProcessorManager']),
        makeCredentialsResolver(),
      );
      expect(result.success).toBe(false);
      expect(result.outcome).toBe('missing-permissions');
      expect(result.permissions?.missing.map((m) => m.code).sort()).toEqual(['customers', 'orders']);
      expect(result.permissions?.missing.find((m) => m.code === 'orders')?.label).toBe('Orders');
    });

    it('should not require a group when no enabled capability uses it', async () => {
      const spy = stubFetchByPath({ products: CANNOT_VIEW, customers: CANNOT_VIEW });
      const result = await adapter.test(
        makeConnection(SITE_URL, ['OrderSource']),
        makeCredentialsResolver(),
      );
      expect(result.success).toBe(true);
      expect(result.permissions?.missing).toEqual([]);
      // products (credentials probe) + orders + webhooks
      expect(spy).toHaveBeenCalledTimes(3);
    });

    it('should leave write access out of unchecked when no enabled capability writes', async () => {
      stubFetchByPath({});
      const result = await adapter.test(
        makeConnection(SITE_URL, ['ShopCategoryBrowser']),
        makeCredentialsResolver(),
      );
      expect(result.success).toBe(true);
      expect(result.permissions?.unchecked).toEqual([]);
    });

    it('should keep the authentication failure when the consumer secret is invalid', async () => {
      stubFetchByPath({
        products: {
          status: 401,
          body: { code: 'woocommerce_rest_authentication_error', message: 'Consumer secret is invalid.' },
        },
      });
      const result = await adapter.test(makeConnection(), makeCredentialsResolver());
      expect(result.success).toBe(false);
      expect(result.status).toBe(401);
      expect(result.outcome).toBeUndefined();
      expect(result.message).toContain('authentication failed');
    });

    it('should fail with the HTTP status, not a missing permission, when a probe answers 500', async () => {
      stubFetchByPath({ taxes: { status: 500, body: {} } });
      const result = await adapter.test(makeConnection(), makeCredentialsResolver());
      expect(result.success).toBe(false);
      expect(result.status).toBe(500);
      expect(result.permissions).toBeUndefined();
    });
  });

  it('should include latencyMs in result', async () => {
    stubFetch(200);
    const result = await adapter.test(makeConnection(), makeCredentialsResolver());
    expect(typeof result.latencyMs).toBe('number');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });
});
