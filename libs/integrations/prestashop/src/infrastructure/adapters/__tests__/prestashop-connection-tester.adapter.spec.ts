/**
 * PrestaShop Connection Tester Adapter Unit Tests
 *
 * Exercises the error-translation path so failures produce structured,
 * UI-safe ConnectionTestResult values instead of throwing.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/__tests__
 */
import {
  PrestashopConnectionTesterAdapter,
  PRESTASHOP_REQUIRED_PERMISSIONS,
} from '../prestashop-connection-tester.adapter';
import * as client from '../../http/prestashop-webservice.client';
import { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { prestashopAdapterManifest } from '../../../prestashop-plugin';
import type { PrestashopResourcePermissions } from '../../../domain/types/prestashop-webservice-permissions.types';

/** What `GET /api` reports for a key granted every listed permission, minus `except`. */
const grantedAllExcept = (...except: string[]): PrestashopResourcePermissions => {
  const granted: PrestashopResourcePermissions = {};
  for (const p of PRESTASHOP_REQUIRED_PERMISSIONS) {
    if (except.includes(p.code)) continue;
    const [resource = '', method = ''] = p.code.split(':');
    granted[resource] = { ...granted[resource], [method.toLowerCase()]: true };
  }
  return granted;
};

describe('PrestashopConnectionTesterAdapter', () => {
  const http: jest.Mocked<HttpTransportFactoryPort> = {
    forConnection: jest.fn().mockReturnValue(jest.fn()),
    evict: jest.fn(),
  };
  const tester = new PrestashopConnectionTesterAdapter(
    http,
    prestashopAdapterManifest.defaultRateLimit
  );
  const resolver: CredentialsResolverPort = {
    get: jest.fn().mockResolvedValue({ webserviceApiKey: 'K' }),
  } as unknown as CredentialsResolverPort;
  const connection = new Connection(
    'c1',
    'prestashop',
    'X',
    'active',
    { baseUrl: 'https://shop.example' },
    'db:ref',
    new Date(),
    new Date(),
    undefined,
    ['ProductMaster'],
  );

  let permitted: jest.SpyInstance<Promise<PrestashopResourcePermissions>, []>;

  beforeEach(() => {
    permitted = jest
      .spyOn(client.PrestashopWebserviceClient.prototype, 'listPermittedResources')
      .mockResolvedValue(grantedAllExcept());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const connectionWithCapabilities = (capabilities: string[]): Connection =>
    new Connection(
      'c4',
      'prestashop',
      'X',
      'active',
      { baseUrl: 'https://shop.example' },
      'db:ref',
      new Date(),
      new Date(),
      undefined,
      capabilities
    );

  // #4459: one `GET /api` names every permission the enabled capabilities need.
  describe('permissions (#4459)', () => {
    beforeEach(() => {
      jest
        .spyOn(client.PrestashopWebserviceClient.prototype, 'listResources')
        .mockResolvedValue([]);
    });

    it('should pass with an empty report when every needed permission is granted', async () => {
      const result = await tester.test(connectionWithCapabilities(['ProductMaster']), resolver);

      expect(result.success).toBe(true);
      expect(result.outcome).toBeUndefined();
      expect(result.permissions).toEqual({ missing: [], optional: [], unchecked: [] });
      expect(permitted).toHaveBeenCalledTimes(1);
    });

    it('should fail naming each missing permission when the key lacks some', async () => {
      permitted.mockResolvedValue(
        grantedAllExcept('orders:GET', 'cart_rules:GET', 'customer_threads:GET')
      );

      const result = await tester.test(connectionWithCapabilities(['OrderSource']), resolver);

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('missing-permissions');
      expect(result.permissions?.missing).toEqual([
        { code: 'orders:GET', label: 'orders', access: 'read', capability: 'OrderSource' },
        { code: 'cart_rules:GET', label: 'cart_rules', access: 'read', capability: 'OrderSource' },
      ]);
      expect(result.permissions?.optional).toEqual([
        {
          code: 'customer_threads:GET',
          label: 'customer_threads',
          access: 'read',
          capability: 'OrderSource',
        },
      ]);
    });

    it('should name a missing write method when only the read is granted', async () => {
      permitted.mockResolvedValue(grantedAllExcept('stock_availables:PUT'));

      const result = await tester.test(connectionWithCapabilities(['InventoryMaster']), resolver);

      expect(result.outcome).toBe('missing-permissions');
      expect(result.permissions?.missing).toEqual([
        {
          code: 'stock_availables:PUT',
          label: 'stock_availables',
          access: 'write',
          capability: 'InventoryMaster',
        },
      ]);
    });

    it('should not require order resources when only the product master is enabled', async () => {
      permitted.mockResolvedValue(
        grantedAllExcept('orders:GET', 'carts:POST', 'specific_prices:DELETE')
      );

      const result = await tester.test(connectionWithCapabilities(['ProductMaster']), resolver);

      expect(result.success).toBe(true);
      expect(result.permissions?.missing).toEqual([]);
    });

    it('should list the OpenLinker module secret as unchecked when order processing is enabled', async () => {
      // Order processing also probes the module (#4462); it answers here.
      http.forConnection.mockReturnValueOnce(
        jest.fn().mockResolvedValue(new Response('{"ok":false,"error":"method-not-allowed"}', { status: 405 }))
      );
      const result = await tester.test(
        connectionWithCapabilities(['OrderProcessorManager']),
        resolver
      );

      expect(result.success).toBe(true);
      expect(result.permissions?.unchecked).toEqual([{ kind: 'module-secret' }]);
    });

    it('should keep the previous unauthorized result when the key is rejected', async () => {
      permitted.mockRejectedValue(
        Object.assign(new Error('Bad key'), { name: 'PrestashopAuthenticationException' })
      );

      const result = await tester.test(connectionWithCapabilities(['OrderSource']), resolver);

      expect(result.success).toBe(false);
      expect(result.status).toBe(401);
      expect(result.outcome).toBeUndefined();
      expect(result.permissions).toBeUndefined();
    });

    it('should not report missing permissions when the root read fails for another reason', async () => {
      permitted.mockRejectedValue(Object.assign(new Error('Server error'), { statusCode: 503 }));

      const result = await tester.test(connectionWithCapabilities(['OrderSource']), resolver);

      expect(result.success).toBe(false);
      expect(result.status).toBe(503);
      expect(result.permissions).toBeUndefined();
    });
  });

  it('returns success when the probe call resolves', async () => {
    jest
      .spyOn(client.PrestashopWebserviceClient.prototype, 'listResources')
      .mockResolvedValue([]);

    const result = await tester.test(connection, resolver);

    expect(result.success).toBe(true);
    expect(result.status).toBe(200);
    // ADR-077: an empty shop names no sales country, which the operator must hear
    // about here - the product master only says so in the worker log.
    expect(result.message).toBe(
      'OK. Warning: no sales country could be resolved, so catalogue prices will be ' +
        'unavailable. Set "salesCountryIso2" on the connection (for example PL).'
    );
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(http.forConnection).toHaveBeenCalledWith(connection, prestashopAdapterManifest.defaultRateLimit);
  });

  it('maps auth failures to success:false with status 401', async () => {
    const err = Object.assign(new Error('Bad key'), {
      name: 'PrestashopAuthenticationException',
    });
    permitted.mockRejectedValue(err);

    const result = await tester.test(connection, resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(401);
    expect(result.message).toBe('Bad key');
  });

  it('propagates explicit statusCode from API exceptions', async () => {
    const err = Object.assign(new Error('Server error'), { statusCode: 503 });
    permitted.mockRejectedValue(err);

    const result = await tester.test(connection, resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(503);
  });

  it('fails gracefully when baseUrl is missing', async () => {
    const broken = new Connection(
      'c2',
      'prestashop',
      'X',
      'active',
      {},
      'db:ref',
      new Date(),
      new Date(),
      undefined,
      [],
    );

    const result = await tester.test(broken, resolver);

    expect(result.success).toBe(false);
    expect(result.message).toMatch(/baseUrl/);
  });

  // A wrong storefront URL breaks order creation while the webservice stays
  // green, so a connection that creates orders also checks the module answers.
  describe('OpenLinker module reachability', () => {
    const ordersConnection = (config: Record<string, unknown>): Connection =>
      new Connection(
        'c4',
        'prestashop',
        'X',
        'active',
        { baseUrl: 'https://shop.example', ...config },
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster', 'OrderProcessorManager'],
      );

    const answer = (status: number, body: string): jest.Mock =>
      jest.fn().mockResolvedValue(new Response(body, { status }));

    beforeEach(() => {
      jest
        .spyOn(client.PrestashopWebserviceClient.prototype, 'listResources')
        .mockResolvedValue([]);
    });

    it('should pass when the module answers its method-not-allowed envelope at the storefront URL', async () => {
      const fetchImpl = answer(405, '{"ok":false,"error":"method-not-allowed","features":["line_prices"]}');
      http.forConnection.mockReturnValueOnce(fetchImpl);

      const result = await tester.test(
        ordersConnection({ storefrontBaseUrl: 'https://front.example/' }),
        resolver
      );

      expect(result.success).toBe(true);
      expect(fetchImpl).toHaveBeenCalledWith(
        'https://front.example/index.php?fc=module&module=openlinker&controller=importorder',
        expect.objectContaining({ method: 'GET' })
      );
    });

    it('should report module-unreachable when the storefront URL answers something else', async () => {
      http.forConnection.mockReturnValueOnce(answer(404, '<html>ngrok: endpoint offline</html>'));

      const result = await tester.test(
        ordersConnection({ storefrontBaseUrl: 'https://old-tunnel.example' }),
        resolver
      );

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('module-unreachable');
      expect(result.status).toBe(404);
      expect(result.message).toContain('https://old-tunnel.example/index.php');
      expect(result.message).toContain('Orders will not reach PrestaShop');
    });

    it('should report module-unreachable on a network failure, probing the webservice URL when no storefront URL is set', async () => {
      const fetchImpl = jest.fn().mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
      http.forConnection.mockReturnValueOnce(fetchImpl);

      const result = await tester.test(ordersConnection({}), resolver);

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('module-unreachable');
      expect(result.message).toContain('https://shop.example/index.php');
      expect(result.message).toContain('ENOTFOUND');
    });

    it('should not probe the module when the connection does not create orders', async () => {
      const fetchImpl = jest.fn();
      http.forConnection.mockReturnValueOnce(fetchImpl);

      await tester.test(connection, resolver);

      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  // ADR-077: the test result names the country catalogue prices are read for,
  // because a wrong one makes taxed products report no price at all.
  describe('sales-country note (ADR-077)', () => {
    interface ShopFixture {
      configurations?: Array<{ id: string; name: string; value: string }>;
      /** Rows the `countries?filter[iso_code]` lookup answers with. */
      countriesByIso?: Array<{ id: string; iso_code: string; active: string }>;
      /** Rows `countries/{id}` answers with. */
      countryById?: Record<string, { id: string; iso_code: string }>;
      taxRules?: Array<{ id: string }>;
    }

    const connectionWith = (config: { salesCountryIso2?: string }): Connection =>
      new Connection(
        'c3',
        'prestashop',
        'X',
        'active',
        { baseUrl: 'https://shop.example', ...config },
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster'],
      );

    type ListResourcesSpy = jest.SpyInstance<
      ReturnType<client.PrestashopWebserviceClient['listResources']>,
      Parameters<client.PrestashopWebserviceClient['listResources']>
    >;

    /** Serve the probe and the sales-country reads, keyed on the resource. */
    const wireShop = (shop: ShopFixture): ListResourcesSpy => {
      jest
        .spyOn(client.PrestashopWebserviceClient.prototype, 'getResource')
        .mockImplementation((resource, id) => {
          const row = shop.countryById?.[String(id)];
          if (resource === 'countries' && row !== undefined) {
            return Promise.resolve(row);
          }
          return Promise.reject(new Error(`unexpected read ${resource}/${String(id)}`));
        });
      return jest
        .spyOn(client.PrestashopWebserviceClient.prototype, 'listResources')
        .mockImplementation((resource) => {
          switch (resource) {
            case 'products':
              return Promise.resolve([]);
            case 'configurations':
              return Promise.resolve(shop.configurations ?? []);
            case 'countries':
              return Promise.resolve(shop.countriesByIso ?? []);
            case 'tax_rules':
              return Promise.resolve(shop.taxRules ?? []);
            default:
              return Promise.reject(new Error(`unexpected list ${resource}`));
          }
        });
    };

    it('should name the country from the connection setting when salesCountryIso2 is set', async () => {
      const list = wireShop({
        configurations: [{ id: '1', name: 'PS_COUNTRY_DEFAULT', value: '21' }],
        countriesByIso: [{ id: '14', iso_code: 'PL', active: '1' }],
        taxRules: [{ id: '3' }],
      });

      const result = await tester.test(connectionWith({ salesCountryIso2: 'PL' }), resolver);

      expect(result.success).toBe(true);
      expect(result.status).toBe(200);
      expect(result.message).toBe('OK. Prices are read for PL (connection setting).');
      expect(list).toHaveBeenCalledWith('tax_rules', { custom: { id_country: 14 } }, 1);
    });

    it('should name the shop default country when no sales country is set', async () => {
      wireShop({
        configurations: [
          { id: '1', name: 'PS_COUNTRY_DEFAULT', value: '14' },
          { id: '2', name: 'PS_TAX', value: '1' },
        ],
        countryById: { '14': { id: '14', iso_code: 'PL' } },
        taxRules: [{ id: '3' }],
      });

      const result = await tester.test(connectionWith({}), resolver);

      expect(result.message).toBe('OK. Prices are read for PL (shop default country).');
    });

    it('should say taxes are switched off and skip the rule check when PS_TAX is 0', async () => {
      const list = wireShop({
        configurations: [
          { id: '1', name: 'PS_COUNTRY_DEFAULT', value: '14' },
          { id: '2', name: 'PS_TAX', value: '0' },
        ],
        countryById: { '14': { id: '14', iso_code: 'PL' } },
      });

      const result = await tester.test(connectionWith({}), resolver);

      expect(result.message).toBe(
        'OK. Prices are read for PL (shop default country); taxes are switched off in the shop.'
      );
      expect(list.mock.calls.some((call) => call[0] === 'tax_rules')).toBe(false);
    });

    // The stock docker install: the shop defaults to the United States, where no
    // tax rule exists, so every taxed product reports no price.
    it('should warn when no tax rule in the shop names the sales country', async () => {
      wireShop({
        configurations: [{ id: '1', name: 'PS_COUNTRY_DEFAULT', value: '21' }],
        countryById: { '21': { id: '21', iso_code: 'US' } },
        taxRules: [],
      });

      const result = await tester.test(connectionWith({}), resolver);

      expect(result.success).toBe(true);
      expect(result.message).toBe(
        'OK. Warning: prices are read for US (shop default country), but no tax rule in the ' +
          'shop names US, so taxed products will report no price. Set "salesCountryIso2" to ' +
          'the country you sell in.'
      );
    });

    it('should warn that no country resolved when the configured country does not exist in the shop', async () => {
      wireShop({
        configurations: [{ id: '1', name: 'PS_COUNTRY_DEFAULT', value: '14' }],
        countriesByIso: [],
        countryById: { '14': { id: '14', iso_code: 'PL' } },
      });

      const result = await tester.test(connectionWith({ salesCountryIso2: 'XX' }), resolver);

      expect(result.success).toBe(true);
      expect(result.message).toBe(
        'OK. Warning: no sales country could be resolved, so catalogue prices will be ' +
          'unavailable. Set "salesCountryIso2" on the connection (for example PL).'
      );
    });

    // The connection itself already proved to work; the note is best-effort.
    it('should still report success when the sales-country check itself fails', async () => {
      jest
        .spyOn(client.PrestashopWebserviceClient.prototype, 'listResources')
        .mockImplementation((resource) =>
          resource === 'products'
            ? Promise.resolve([])
            : Promise.reject(Object.assign(new Error('Server error'), { statusCode: 503 }))
        );

      const result = await tester.test(connectionWith({}), resolver);

      expect(result.success).toBe(true);
      expect(result.status).toBe(200);
      expect(result.message).toBe('OK. The sales country could not be checked.');
    });
  });
});
