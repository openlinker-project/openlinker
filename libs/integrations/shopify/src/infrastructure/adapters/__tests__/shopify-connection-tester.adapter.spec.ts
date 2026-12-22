import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort, WebhookSecretProviderPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import {
  SHOPIFY_OPTIONAL_SCOPES,
  SHOPIFY_PUBLISHER_SCOPES,
  SHOPIFY_REQUIRED_SCOPES,
} from '../../../shopify.constants';
import { createShopifyClientRuntime } from '../../http/shopify-client.builder';
import { ShopifyConnectionTesterAdapter } from '../shopify-connection-tester.adapter';

const RATE_LIMIT = { requestsPerMinute: 240, maxConcurrent: 4 };

const ALL_SCOPES = [...SHOPIFY_REQUIRED_SCOPES, ...SHOPIFY_PUBLISHER_SCOPES, ...SHOPIFY_OPTIONAL_SCOPES];

function connection(config: Record<string, unknown> = {}, enabledCapabilities: string[] = ['ProductMaster']): Connection {
  return {
    id: 'conn-1',
    platformType: 'shopify',
    name: 'Shop',
    status: 'active',
    enabledCapabilities,
    config: { storeDomain: 'my-shop.myshopify.com', ...config },
    credentialsRef: 'db:cred-1',
  } as unknown as Connection;
}

const SHOP_CONTEXT = {
  data: {
    shop: { id: 'gid://shopify/Shop/1', name: 'Dev Shop', myshopifyDomain: 'my-shop.myshopify.com', currencyCode: 'PLN', taxesIncluded: true },
    location: { id: 'gid://shopify/Location/1', name: 'Main', isActive: true },
    locations: {
      nodes: [
        { id: 'gid://shopify/Location/1', name: 'Main', isActive: true },
        { id: 'gid://shopify/Location/2', name: 'Back room', isActive: true },
      ],
    },
  },
};

function scopes(handles: readonly string[]): unknown {
  return { data: { currentAppInstallation: { accessScopes: handles.map((handle) => ({ handle })) } } };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

const ONE_ORDER = { data: { orders: { nodes: [{ id: 'gid://shopify/Order/1', email: 'a@b.pl', phone: null }] } } };

/**
 * Answers each GraphQL operation by its name, since the shop context and the
 * order probe run concurrently. A missing answer fails the call loudly.
 */
function shopify(answers: { scopes: unknown; shop?: unknown; orders?: unknown }): jest.Mock {
  return jest.fn((_url: string, init: { body: string }) => {
    const { query } = JSON.parse(init.body) as { query: string };
    const body = query.includes('OlConnectionTestScopes')
      ? answers.scopes
      : query.includes('OlConnectionTestProtectedData')
        ? answers.orders
        : query.includes('OlShopContext')
          ? (answers.shop ?? SHOP_CONTEXT)
          : undefined;
    if (body === undefined) {
      return Promise.reject(new Error(`unexpected query: ${query.slice(0, 60)}`));
    }
    return Promise.resolve(body instanceof Response ? body : json(body));
  });
}

function sentQueries(fetchImpl: jest.Mock): string[] {
  return fetchImpl.mock.calls.map(([, init]: [string, { body: string }]) => (JSON.parse(init.body) as { query: string }).query);
}

function setup(
  fetchImpl: jest.Mock,
  credentials: unknown = { accessToken: 'shpat_x' },
): { tester: ShopifyConnectionTesterAdapter; resolver: CredentialsResolverPort; http: HttpTransportFactoryPort } {
  const http = { forConnection: jest.fn().mockReturnValue(fetchImpl) } as unknown as HttpTransportFactoryPort;
  const resolver = { get: jest.fn().mockResolvedValue(credentials) } as unknown as CredentialsResolverPort;
  const tester = new ShopifyConnectionTesterAdapter(http, RATE_LIMIT, undefined, createShopifyClientRuntime());
  return { tester, resolver, http };
}

describe('ShopifyConnectionTesterAdapter', () => {
  it('should report shop name, currency, tax mode and location through the store bucket', async () => {
    const fetchImpl = shopify({ scopes: scopes(ALL_SCOPES) });
    const { tester, resolver, http } = setup(fetchImpl);
    const conn = connection();

    const result = await tester.test(conn, resolver);

    expect(result).toMatchObject({
      success: true,
      message: 'OK - Dev Shop (PLN, prices include tax, location Main)',
      permissions: { missing: [], optional: [], unchecked: [] },
    });
    expect(http.forConnection).toHaveBeenCalledWith(conn, RATE_LIMIT, {
      bucketKey: 'shopify:store:my-shop.myshopify.com',
    });
  });

  describe('permissions (#4459)', () => {
    const ALL_CAPABILITIES = ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OrderProcessorManager', 'ProductPublisher'];

    it('should pass with nothing missing when every scope is granted and the order read is approved', async () => {
      const fetchImpl = shopify({ scopes: scopes(ALL_SCOPES), orders: ONE_ORDER });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ALL_CAPABILITIES), resolver);

      expect(result.success).toBe(true);
      expect(result.permissions).toEqual({ missing: [], optional: [], unchecked: [] });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('should fail naming every missing scope at once when several are not granted', async () => {
      const granted = ALL_SCOPES.filter((s) => !['read_customers', 'write_order_edits', 'write_returns'].includes(s));
      const fetchImpl = shopify({ scopes: scopes(granted) });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ALL_CAPABILITIES), resolver);

      expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
      expect(result.permissions?.missing).toEqual([
        { code: 'read_customers', label: 'read_customers', access: 'read', capability: 'OrderSource' },
        { code: 'write_order_edits', label: 'write_order_edits', access: 'write', capability: 'OrderProcessorManager' },
        { code: 'write_returns', label: 'write_returns', access: 'write', capability: 'OrderSource' },
      ]);
      // Without the order scopes the one-order read cannot tell; it is not sent.
      expect(sentQueries(fetchImpl).some((q) => q.includes('OlConnectionTestProtectedData'))).toBe(false);
      expect(result.permissions?.unchecked).toEqual([{ kind: 'buyer-data-role', label: 'Protected customer data' }]);
    });

    it('should count a granted write scope as its read scope too', async () => {
      const fetchImpl = shopify({ scopes: scopes(ALL_SCOPES.filter((s) => s !== 'read_products')) });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ['ProductMaster']), resolver);

      expect(result.success).toBe(true);
    });

    it('should not require order or return scopes when the connection only reads the catalogue', async () => {
      const fetchImpl = shopify({ scopes: scopes(['read_products', 'read_locations']) });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ['ProductMaster']), resolver);

      expect(result.success).toBe(true);
      expect(result.permissions?.missing).toEqual([]);
      expect(result.permissions?.optional.map((p) => p.code)).toEqual(['write_draft_orders']);
      expect(sentQueries(fetchImpl).some((q) => q.includes('OlConnectionTestProtectedData'))).toBe(false);
    });

    it('should report protected customer data missing when Shopify refuses the order fields as not approved', async () => {
      const fetchImpl = shopify({
        scopes: scopes(ALL_SCOPES),
        orders: {
          data: { orders: { nodes: [{ id: 'gid://shopify/Order/1', email: null, phone: null }] } },
          errors: [{ message: 'This app is not approved to use the email field.', path: ['orders', 'nodes', 0, 'email'] }],
        },
      });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ['OrderSource']), resolver);

      expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
      expect(result.permissions?.missing).toEqual([
        { code: 'protected_customer_data', label: 'Protected customer data', access: 'read', capability: 'OrderSource' },
      ]);
    });

    it('should list protected customer data as unchecked when the store has no orders', async () => {
      const fetchImpl = shopify({ scopes: scopes(ALL_SCOPES), orders: { data: { orders: { nodes: [] } } } });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ['OrderSource']), resolver);

      expect(result.success).toBe(true);
      expect(result.permissions?.unchecked).toEqual([{ kind: 'buyer-data-role', label: 'Protected customer data' }]);
    });

    it('should fail as before, not as a missing permission, when the order read fails for another reason', async () => {
      const fetchImpl = shopify({ scopes: scopes(ALL_SCOPES), orders: json({ errors: 'boom' }, 500) });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ['OrderSource']), resolver);

      expect(result).toMatchObject({ success: false, status: 500 });
      expect(result.outcome).toBeUndefined();
    });

    it('should name read_locations among the missing scopes without reading the shop', async () => {
      const fetchImpl = shopify({ scopes: scopes(['read_products', 'write_inventory']) });
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection({}, ['InventoryMaster']), resolver);

      expect(result.outcome).toBe('missing-permissions');
      expect(result.permissions?.missing.map((p) => p.code)).toEqual(['read_locations']);
      expect(sentQueries(fetchImpl).some((q) => q.includes('OlShopContext'))).toBe(false);
    });

    it('should keep the previous outcome when Shopify rejects the access token', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(json({ errors: '[API] Invalid API key or access token' }, 401));
      const { tester, resolver } = setup(fetchImpl);

      const result = await tester.test(connection(), resolver);

      expect(result).toMatchObject({ success: false, status: 401 });
      expect(result.outcome).toBeUndefined();
      expect(result.permissions).toBeUndefined();
    });

    it('should send queries only', async () => {
      const fetchImpl = shopify({ scopes: scopes(ALL_SCOPES), orders: ONE_ORDER });
      const { tester, resolver } = setup(fetchImpl);

      await tester.test(connection({}, ALL_CAPABILITIES), resolver);

      expect(sentQueries(fetchImpl).every((q) => q.trimStart().startsWith('query '))).toBe(true);
    });
  });

  describe('stale webhook secret (#3981)', () => {
    const allScopes = (): jest.Mock => shopify({ scopes: scopes(ALL_SCOPES) });

    function withSecret(stored: string | null, clientSecret = 'current-secret'): {
      tester: ShopifyConnectionTesterAdapter;
      resolver: CredentialsResolverPort;
    } {
      const fetchImpl = allScopes();
      const http = { forConnection: jest.fn().mockReturnValue(fetchImpl) } as unknown as HttpTransportFactoryPort;
      const resolver = {
        get: jest.fn().mockResolvedValue({ accessToken: 'shpat_x', clientId: 'id', clientSecret }),
      } as unknown as CredentialsResolverPort;
      const secrets = {
        has: jest.fn().mockResolvedValue(stored !== null),
        getSecret: jest.fn().mockResolvedValue(stored),
        invalidate: jest.fn(),
      } as unknown as WebhookSecretProviderPort;
      return {
        tester: new ShopifyConnectionTesterAdapter(http, RATE_LIMIT, undefined, createShopifyClientRuntime(), secrets),
        resolver,
      };
    }

    it('should warn when the webhook secret no longer matches the app client secret', async () => {
      const { tester, resolver } = withSecret('old-secret');

      const result = await tester.test(connection({ webhooksConfigured: true }), resolver);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Webhooks will be refused');
    });

    it('should say nothing when the secrets match or webhooks are not configured', async () => {
      const matching = withSecret('current-secret');
      expect((await matching.tester.test(connection({ webhooksConfigured: true }), matching.resolver)).message).not.toContain(
        'Webhooks',
      );

      const notConfigured = withSecret('old-secret');
      expect((await notConfigured.tester.test(connection(), notConfigured.resolver)).message).not.toContain('Webhooks');
    });
  });

  it('should pass but name a missing optional scope and what it switches off', async () => {
    const fetchImpl = shopify({ scopes: scopes(SHOPIFY_REQUIRED_SCOPES), orders: ONE_ORDER });
    const { tester, resolver } = setup(fetchImpl);

    const result = await tester.test(connection({}, ['ProductMaster', 'OrderSource']), resolver);

    expect(result.success).toBe(true);
    expect(result.message).toContain(
      'write_draft_orders (product tax rates are not read, and a store whose prices exclude tax reports no prices)',
    );
    expect(result.message).toContain('read_shipping (delivery methods are offered only as seen on recent orders)');
    expect(result.permissions?.optional.map((p) => p.code)).toEqual(['write_draft_orders', 'read_shipping', 'read_all_orders']);
  });

  describe('publisher scopes (#3979)', () => {
    const withoutPublications = (): jest.Mock =>
      shopify({ scopes: scopes([...SHOPIFY_REQUIRED_SCOPES, ...SHOPIFY_OPTIONAL_SCOPES]), orders: ONE_ORDER });

    it('should pass a connection that does not publish without asking for the publisher scopes', async () => {
      const { tester, resolver } = setup(withoutPublications());

      const result = await tester.test(connection({}, ['ProductMaster', 'InventoryMaster', 'OrderSource']), resolver);

      expect(result.success).toBe(true);
      expect(result.permissions).toEqual({ missing: [], optional: [], unchecked: [] });
    });

    it('should fail a connection with Product publisher that lacks the publisher scopes', async () => {
      const { tester, resolver } = setup(withoutPublications());

      const result = await tester.test(connection({}, ['ProductPublisher']), resolver);

      expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
      expect(result.permissions?.missing.map((p) => p.code)).toEqual(['read_publications', 'write_publications']);
    });
  });

  it('should report the configured location when one is set', async () => {
    const fetchImpl = shopify({ scopes: scopes(SHOPIFY_REQUIRED_SCOPES) });
    const { tester, resolver } = setup(fetchImpl);

    const result = await tester.test(connection({ locationId: '2' }), resolver);

    expect(result.message).toContain('location Back room');
  });

  it('should fail naming locationId when the shop does not list the configured location (K06)', async () => {
    const fetchImpl = shopify({ scopes: scopes(ALL_SCOPES) });
    const { tester, resolver } = setup(fetchImpl);

    const result = await tester.test(connection({ locationId: '999999999999' }), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain('locationId');
  });

  it.each([
    ['app_not_installed', 'not installed on this store'],
    ['shop_not_permitted', 'connect it with OAuth instead'],
    ['invalid_client', 'check both'],
  ])('should name the cause when the token grant answers %s (K02/K03/G03)', async (code, fragment) => {
    const fetchImpl = jest.fn().mockResolvedValue(json({ error: code }, 400));
    const { tester, resolver } = setup(fetchImpl, { clientId: 'id', clientSecret: 'secret' });

    const result = await tester.test(connection(), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain(fragment);
  });

  it('should refuse an unsupported API version before any call', async () => {
    const fetchImpl = jest.fn();
    const { tester, resolver } = setup(fetchImpl);

    const result = await tester.test(connection({ apiVersion: '2026-13' }), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain('apiVersion');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
