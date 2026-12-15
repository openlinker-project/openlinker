/**
 * AmazonConnectionTesterAdapter tests (#3741 foundation)
 *
 * Drives the real factory, token provider and client over a stubbed
 * transport: one LWA call, then the participations probe and one probe per
 * role an enabled capability needs (#4459), answered by path.
 *
 * @module libs/integrations/amazon/src/infrastructure/adapters/__tests__
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { AmazonConnectionTesterAdapter } from '../amazon-connection-tester.adapter';

const CREDENTIALS = { clientId: 'cid', clientSecret: 'cs', refreshToken: 'Atzr|t' };

function connection(config: Record<string, unknown>, enabledCapabilities: string[] = []): Connection {
  return {
    id: 'conn-amz-1',
    platformType: 'amazon',
    name: 'Amazon DE',
    status: 'active',
    config,
    credentialsRef: 'db:ref-1',
    enabledCapabilities,
    adapterKey: 'amazon.spapi.v1',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const resolver = (credentials: unknown = CREDENTIALS): CredentialsResolverPort =>
  ({ get: jest.fn().mockResolvedValue(credentials) }) as unknown as CredentialsResolverPort;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

/** A transport answering LWA first, then the probe. Each test gets its own credentials, so no memo leaks. */
function transport(...responses: Response[]): { http: HttpTransportFactoryPort; fetchImpl: jest.Mock } {
  const fetchImpl = jest.fn();
  for (const r of responses) {
    fetchImpl.mockResolvedValueOnce(r);
  }
  return { http: { forConnection: jest.fn().mockReturnValue(fetchImpl), evict: jest.fn() } as unknown as HttpTransportFactoryPort, fetchImpl };
}

const participations = (...ids: string[]): Record<string, unknown> => ({
  payload: ids.map((id) => ({ marketplace: { id }, participation: { isParticipating: true } })),
});

const DENIED = { errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] };

/**
 * A transport answering by path: LWA always mints a token, the participations
 * probe answers `participationsBody`, and every other SP-API path 200 unless
 * listed in `overrides` (path prefix -> response factory).
 */
function router(
  participationsBody: unknown,
  overrides: Record<string, () => Response> = {},
): { http: HttpTransportFactoryPort; fetchImpl: jest.Mock } {
  const fetchImpl = jest.fn((url: string) => {
    const path = new URL(url).pathname;
    if (path === '/auth/o2/token') {
      return Promise.resolve(json(200, { access_token: 'Atza|r', expires_in: 3600 }));
    }
    const override = Object.entries(overrides).find(([prefix]) => path.startsWith(prefix));
    if (override !== undefined) {
      return Promise.resolve(override[1]());
    }
    if (path === '/sellers/v1/marketplaceParticipations') {
      return Promise.resolve(json(200, participationsBody));
    }
    return Promise.resolve(json(200, {}));
  });
  return { http: { forConnection: jest.fn().mockReturnValue(fetchImpl), evict: jest.fn() } as unknown as HttpTransportFactoryPort, fetchImpl };
}

const denied = (): Response => json(403, DENIED);

function calledPaths(fetchImpl: jest.Mock): string[] {
  return fetchImpl.mock.calls.map((call) => new URL((call as [string])[0]).pathname);
}

/** URL of the n-th transport call. */
function calledUrl(fetchImpl: jest.Mock, index: number): string {
  return (fetchImpl.mock.calls[index] as [string, RequestInit])[0];
}

let seq = 0;
const uniqueCredentials = (): typeof CREDENTIALS => ({ ...CREDENTIALS, refreshToken: `Atzr|t${(seq += 1)}` });

describe('AmazonConnectionTesterAdapter', () => {
  it('should pass when the seller sells in every configured marketplace', async () => {
    const { http, fetchImpl } = router(participations('A1PA6795UKMFR9', 'A13V1IB3VIYZZH'));
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: true, status: 200 });
    expect(result.permissions?.missing).toEqual([]);
    expect(fetchImpl.mock.calls.map((call) => (call as [string])[0])).toContain(
      'https://sellingpartnerapi-eu.amazon.com/sellers/v1/marketplaceParticipations',
    );
  });

  it('should probe one read-only GET per role when every role is granted', async () => {
    const { http, fetchImpl } = router(participations('A1PA6795UKMFR9'));
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: true });
    expect(new Set(calledPaths(fetchImpl))).toEqual(
      new Set([
        '/auth/o2/token',
        '/sellers/v1/marketplaceParticipations',
        '/orders/2026-01-01/orders',
        '/definitions/2020-09-01/productTypes',
        '/fba/inventory/v1/summaries',
      ]),
    );
    for (const call of fetchImpl.mock.calls) {
      const init = (call as [string, RequestInit | undefined])[1];
      if (!(call as [string])[0].includes('/auth/o2/token')) {
        expect(init?.method ?? 'GET').toBe('GET');
      }
    }
  });

  it('should report missing-permissions naming each role when some probes are refused', async () => {
    const { http } = router(participations('A1PA6795UKMFR9'), {
      '/definitions/': denied,
      '/fba/': denied,
    });
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }, ['OfferManager', 'FulfillmentExecutor']),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
    expect(result.permissions?.missing.map((m) => m.code)).toEqual(['product-listing', 'amazon-fulfillment']);
    expect(result.permissions?.missing.map((m) => m.label)).toEqual(['Product Listing', 'Amazon Fulfillment']);
    expect(result.message).toContain('authorize the app again');
  });

  it('should report Selling Partner Insights missing when only the participations probe is refused', async () => {
    const { http } = router(participations(), { '/sellers/': denied });
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }, ['OrderSource']),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
    expect(result.permissions?.missing).toEqual([
      { code: 'selling-partner-insights', label: 'Selling Partner Insights', access: 'read' },
    ]);
  });

  it('should not require a role when the capabilities using it are disabled', async () => {
    const { http, fetchImpl } = router(participations('A1PA6795UKMFR9'), { '/fba/': denied });
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }, ['OrderSource']),
      resolver(uniqueCredentials()),
    );

    expect(result.success).toBe(true);
    expect(calledPaths(fetchImpl)).not.toContain('/fba/inventory/v1/summaries');
    expect(calledPaths(fetchImpl)).not.toContain('/definitions/2020-09-01/productTypes');
  });

  it('should require Amazon Fulfillment for InventoryMaster when the connection reads FBA stock', async () => {
    const { http } = router(participations('A1PA6795UKMFR9'), { '/fba/': denied });
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection(
        { marketplaceIds: ['A1PA6795UKMFR9'], fbaLocationId: 'ol_location_fba', stockLocationOverride: 'ol_location_main' },
        ['InventoryMaster'],
      ),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
    expect(result.permissions?.missing.map((m) => m.code)).toEqual(['amazon-fulfillment']);
  });

  it('should list buyer data and refund roles as unchecked when orders and refunds are enabled', async () => {
    const { http } = router(participations('A1PA6795UKMFR9'));
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'], refundsEnabled: true }, ['OrderSource']),
      resolver(uniqueCredentials()),
    );

    expect(result.success).toBe(true);
    expect(result.permissions?.unchecked).toEqual([
      { kind: 'buyer-data-role', label: 'Direct-to-Consumer Shipping' },
      { kind: 'key-permissions', label: 'Payment Initiation' },
    ]);
  });

  it('should leave the buyer data role out when orders are disabled', async () => {
    const { http } = router(participations('A1PA6795UKMFR9'));
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }, ['OfferManager']),
      resolver(uniqueCredentials()),
    );

    expect(result.permissions?.unchecked).toEqual([]);
  });

  it('should fail with the probe error, not a missing role, when a probe answers 5xx', async () => {
    const { http } = router(participations('A1PA6795UKMFR9'), {
      '/definitions/': () => json(503, { errors: [{ code: 'ServiceUnavailable', message: 'down' }] }),
    });
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, status: 503 });
    expect(result.outcome).not.toBe('missing-permissions');
    expect(result.permissions).toBeUndefined();
  });

  it('should fail and name a configured marketplace the seller does not sell in', async () => {
    const { http } = router(participations('A1PA6795UKMFR9'));
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9', 'A1C3SOZRARQ6R3'] }),
      resolver(uniqueCredentials()),
    );

    expect(result.success).toBe(false);
    expect(result.message).toContain('A1C3SOZRARQ6R3');
  });

  it('should skip the marketplace check on the sandbox', async () => {
    const { http, fetchImpl } = transport(
      json(200, { access_token: 'Atza|1' }),
      json(200, participations('ATVPDKIKX0DER')),
    );
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ environment: 'sandbox', marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(uniqueCredentials()),
    );

    expect(result.success).toBe(true);
    expect(calledUrl(fetchImpl, 1)).toContain('sandbox.sellingpartnerapi-eu.amazon.com');
  });

  it('should report refused credentials as unauthorized without echoing them', async () => {
    const credentials = uniqueCredentials();
    const { http } = transport(json(400, { error: 'invalid_grant' }));
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(credentials),
    );

    expect(result).toMatchObject({ success: false, outcome: 'unauthorized' });
    expect(result.message).not.toContain(credentials.refreshToken);
  });

  it('should report misconfigured, not bad credentials, when every probe is refused', async () => {
    // The client renews the token once on a 403 Unauthorized, so each refused
    // probe is answered twice, with a fresh token in between. With no probe
    // passing, a missing role cannot be told from a bad grant.
    const { http } = router(participations(), {
      '/sellers/': denied,
      '/orders/': denied,
      '/definitions/': denied,
      '/fba/': denied,
    });
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, status: 403, outcome: 'misconfigured' });
    expect(result.message).toContain('lacks a role');
  });

  it('should explain a throttled test instead of passing the Amazon message through', async () => {
    const { http } = router(participations(), {
      '/sellers/': () =>
        json(429, { errors: [{ code: 'QuotaExceeded', message: 'You exceeded your quota for the requested resource.' }] }),
    });
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, status: 429 });
    expect(result.message).toContain('one connection test a minute');
  });

  it('should report an unusable config as misconfigured before any call', async () => {
    const { http, fetchImpl } = transport();
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: [] }),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, outcome: 'misconfigured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('should collapse a network failure to a fixed sentence', async () => {
    const http = {
      forConnection: jest.fn().mockReturnValue(jest.fn().mockRejectedValue(new TypeError('getaddrinfo ENOTFOUND internal-host'))),
      evict: jest.fn(),
    } as unknown as HttpTransportFactoryPort;
    const result = await new AmazonConnectionTesterAdapter(http).test(
      connection({ marketplaceIds: ['A1PA6795UKMFR9'] }),
      resolver(uniqueCredentials()),
    );

    expect(result).toMatchObject({ success: false, outcome: 'unreachable' });
    expect(result.message).not.toContain('internal-host');
  });
});
