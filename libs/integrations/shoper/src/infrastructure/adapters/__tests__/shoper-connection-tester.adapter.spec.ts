import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { ShoperConnectionTesterAdapter } from '../shoper-connection-tester.adapter';

const TOKEN = 'secret-token-value';

function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn-1',
    platformType: 'shoper',
    name: 'Shop',
    status: 'active',
    config: { baseUrl: 'xxxxx.shoparena.pl' },
    credentialsRef: 'db:cred-1',
    ...overrides,
  } as Connection;
}

const RATE_LIMIT = { requestsPerMinute: 300, maxConcurrent: 4 };

function setup(
  fetchImpl: jest.Mock,
  credentials: unknown = { token: TOKEN }
): {
  tester: ShoperConnectionTesterAdapter;
  resolver: CredentialsResolverPort;
  http: HttpTransportFactoryPort;
} {
  const http = {
    forConnection: jest.fn().mockReturnValue(fetchImpl),
  } as unknown as HttpTransportFactoryPort;
  const resolver = {
    get: jest.fn().mockResolvedValue(credentials),
  } as unknown as CredentialsResolverPort;
  return { tester: new ShoperConnectionTesterAdapter(http, RATE_LIMIT), resolver, http };
}

function reply(status: number, body: unknown = {}): jest.Mock {
  // A fresh Response per call: the area probes read a body each.
  return jest.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

const APP_CONFIG = { default_language_name: 'pl_PL' };

/** application-config answers 200; each area resource answers from `areas` (default 200). */
function shop(areas: Record<string, { status: number; body?: unknown }> = {}): jest.Mock {
  return jest.fn().mockImplementation((url: string) => {
    const resource = new URL(url).pathname.replace('/webapi/rest/', '');
    const answer =
      resource === 'application-config'
        ? { status: 200, body: APP_CONFIG }
        : areas[resource] ?? { status: 200, body: { list: [], count: 0, pages: 0 } };
    return Promise.resolve(new Response(JSON.stringify(answer.body ?? {}), { status: answer.status }));
  });
}

const DENIED = { status: 403, body: { error: 'insufficient_scope' } };

function probedResources(fetchImpl: jest.Mock): string[] {
  return fetchImpl.mock.calls
    .map(([url]: [string]) => new URL(url).pathname.replace('/webapi/rest/', ''))
    .filter((r: string) => r !== 'application-config')
    .sort();
}

describe('ShoperConnectionTesterAdapter', () => {
  it('should succeed when application-config answers 200, through the connection-bound transport', async () => {
    const fetchImpl = reply(200, { default_language_name: 'pl_PL' });
    const { tester, resolver, http } = setup(fetchImpl);
    const conn = connection();

    const result = await tester.test(conn, resolver);

    expect(result).toMatchObject({ success: true, status: 200, message: 'OK' });
    expect(http.forConnection).toHaveBeenCalledWith(conn, RATE_LIMIT, {
      bucketKey: 'shoper:host:xxxxx.shoparena.pl',
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://xxxxx.shoparena.pl/webapi/rest/application-config',
      expect.anything()
    );
  });

  it('should pace against the shop bucket, normalised, when the baseUrl carries a scheme and upper case', async () => {
    const fetchImpl = reply(200, { default_language_name: 'pl_PL' });
    const { tester, resolver, http } = setup(fetchImpl);
    const conn = connection({ config: { baseUrl: 'https://XXXXX.shoparena.pl' } });

    await tester.test(conn, resolver);

    expect(http.forConnection).toHaveBeenCalledWith(conn, RATE_LIMIT, {
      bucketKey: 'shoper:host:xxxxx.shoparena.pl',
    });
  });

  it('should pass with every applicable area probed read-only when all are granted', async () => {
    const fetchImpl = shop();
    const { tester, resolver } = setup(fetchImpl);

    const result = await tester.test(
      connection({ enabledCapabilities: ['OrderSource'] }),
      resolver
    );

    expect(result).toMatchObject({ success: true, status: 200, message: 'OK' });
    expect(result.permissions).toEqual({
      missing: [],
      optional: [],
      unchecked: [{ kind: 'write-access', label: 'dodawanie/edycja' }],
    });
    expect(probedResources(fetchImpl)).toEqual([
      'currencies',
      'orders',
      'parcels',
      'payments',
      'shippings',
      'statuses',
      'users',
      'webhooks',
    ]);
    for (const [url, init] of fetchImpl.mock.calls as [string, RequestInit | undefined][]) {
      expect(init?.method ?? 'GET').toBe('GET');
      if (!url.endsWith('application-config')) expect(url).toContain('limit=1');
    }
  });

  it('should fail naming every missing area in one run when the token lacks several', async () => {
    const { tester, resolver } = setup(shop({ payments: DENIED, users: DENIED, currencies: DENIED }));

    const result = await tester.test(
      connection({ enabledCapabilities: ['OrderSource'] }),
      resolver
    );

    expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
    expect(result.permissions?.missing.map((m) => m.label).sort()).toEqual([
      'Klienci',
      'Płatności',
      'Waluty',
    ]);
    expect(result.permissions?.missing.every((m) => m.capability === 'OrderSource')).toBe(true);
  });

  it('should pass with an optional finding when only webhooks are not granted', async () => {
    const { tester, resolver } = setup(shop({ webhooks: DENIED }));

    const result = await tester.test(
      connection({ enabledCapabilities: ['ProductMaster'] }),
      resolver
    );

    expect(result.success).toBe(true);
    expect(result.permissions?.optional.map((m) => m.code)).toEqual(['webhooks']);
  });

  it('should not probe order areas when only catalogue capabilities are enabled', async () => {
    const fetchImpl = shop({ orders: DENIED, payments: DENIED });
    const { tester, resolver } = setup(fetchImpl);

    const result = await tester.test(
      connection({ enabledCapabilities: ['ProductMaster', 'InventoryMaster'] }),
      resolver
    );

    expect(result.success).toBe(true);
    expect(probedResources(fetchImpl)).toEqual([
      'categories',
      'product-stocks',
      'products',
      'taxes',
      'webhooks',
    ]);
  });

  it('should fail with the usual outcome, not a missing area, when a probe times out or errors', async () => {
    const { tester, resolver } = setup(shop({ payments: { status: 503 } }));

    const result = await tester.test(
      connection({ enabledCapabilities: ['OrderSource'] }),
      resolver
    );

    expect(result).toMatchObject({ success: false, status: 503 });
    expect(result.outcome).not.toBe('missing-permissions');
    expect(result.permissions).toBeUndefined();
  });

  it('should explain a 401 as a rejected token', async () => {
    const { tester, resolver } = setup(reply(401, { error: 'unauthorized_client' }));

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: false, status: 401 });
    expect(result.message).toContain('rejected the API token');
  });

  it('should not nudge towards extra permissions on a 403', async () => {
    const { tester, resolver } = setup(reply(403, { error: 'insufficient_scope' }));

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: false, status: 403 });
    expect(result.message).toContain('needs no special area');
    expect(result.message).not.toContain('produkty');
  });

  it('should fail when a host answers 200 with JSON that is not application-config', async () => {
    const { tester, resolver } = setup(reply(200, { hello: 'world' }));

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: false, status: 200 });
    expect(result.message).toContain('not like a Shoper REST API');
  });

  it('should fail when a host answers 200 with a non-JSON page', async () => {
    const { tester, resolver } = setup(
      jest.fn().mockResolvedValue(new Response('<html>parked</html>', { status: 200 }))
    );

    const result = await tester.test(connection(), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain('unreadable response');
  });

  it('should say the REST API was not found on a 404', async () => {
    const { tester, resolver } = setup(reply(404));

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: false, status: 404 });
    expect(result.message).toContain('not found');
  });

  it('should report an unexpected 5xx without leaking the shop body', async () => {
    const { tester, resolver } = setup(reply(503, { error: 'server_error' }));

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: false, status: 503 });
    expect(result.message).toContain('HTTP 503');
  });

  it('should surface the underlying network error', async () => {
    const { tester, resolver } = setup(
      jest.fn().mockRejectedValue(new Error('getaddrinfo ENOTFOUND'))
    );

    const result = await tester.test(connection(), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain('ENOTFOUND');
  });

  it.each([
    ['no baseUrl', { config: {} }, 'Invalid connection config'],
    ['a private baseUrl', { config: { baseUrl: '10.0.0.1' } }, 'Invalid connection config'],
    ['no credentialsRef', { credentialsRef: '' }, 'no stored credentials'],
  ])('should fail without any request when the connection has %s', async (_label, patch, text) => {
    const fetchImpl = jest.fn();
    const { tester, resolver } = setup(fetchImpl);

    const result = await tester.test(connection(patch as Partial<Connection>), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain(text);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('should fail when the stored credentials carry no token', async () => {
    const fetchImpl = jest.fn();
    const { tester, resolver } = setup(fetchImpl, {});

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({
      success: false,
      message: 'Stored credentials have no API token',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('should never throw or return the token, even when credential resolution fails', async () => {
    const { tester, resolver } = setup(reply(200));
    (resolver.get as jest.Mock).mockRejectedValue(new Error('vault unavailable'));

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: false, message: 'vault unavailable' });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });
});
