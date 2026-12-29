/**
 * Infakt Connection Tester — unit tests
 *
 * Stubs `global.fetch` to verify the probe maps a 2xx to success, a 401 to a
 * clear auth failure, and a transport error to a failure result — never
 * throwing (the tester always returns a `ConnectionTestResult`). Includes the
 * https guard on the legacy `baseUrl` override (#2179 review round 3,
 * Important #1): a `http://` override must surface as an actionable FAILED
 * result and never reach the network.
 *
 * @module libs/integrations/infakt/src/infrastructure/adapters/__tests__
 */
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';
import { InfaktConnectionTesterAdapter } from '../infakt-connection-tester.adapter';

function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn-1',
    platformType: 'infakt',
    name: 'Infakt',
    status: 'active',
    config: {},
    credentialsRef: 'ref-1',
    enabledCapabilities: [],
    adapterKey: 'infakt.accounting.v1',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

const resolver: CredentialsResolverPort = { get: jest.fn().mockResolvedValue({ apiKey: 'k-123' }) };

function fakeResponse(ok: boolean, status: number): Response {
  return {
    ok,
    status,
    // Real v3 list envelope (#1926) — the tester only asserts 2xx and discards
    // the body, but a stale fake shape here is exactly the kind of red herring
    // that made the #1373/#1374 envelope mistake look corroborated.
    text: (): Promise<string> =>
      Promise.resolve(
        ok
          ? '{"metainfo":{"count":10,"total_count":0,"next":null,"previous":null},"entities":[]}'
          : '{"error":"unauthorized"}',
      ),
  } as unknown as Response;
}

const originalFetch = global.fetch;

describe('InfaktConnectionTesterAdapter', () => {
  let tester: InfaktConnectionTesterAdapter;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    const http: jest.Mocked<HttpTransportFactoryPort> = {
      forConnection: jest.fn().mockReturnValue(fetchMock),
      evict: jest.fn(),
    };
    tester = new InfaktConnectionTesterAdapter(http);
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should return success with the probe status on a 2xx response', async () => {
    fetchMock.mockResolvedValue(fakeResponse(true, 200));

    const result = await tester.test(connection(), resolver);

    expect(result.success).toBe(true);
    expect(result.status).toBe(200);
    expect(result.message).toContain('credentials accepted');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('should return a failure with status 401 when the key is rejected', async () => {
    fetchMock.mockResolvedValue(fakeResponse(false, 401));

    const result = await tester.test(connection(), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(401);
    expect(result.outcome).toBe('unauthorized');
    expect(result.permissions).toBeUndefined();
  });

  describe('permission report (#4459)', () => {
    it('should pass with key permissions and the KSeF lane unchecked when all granted and Invoicing is enabled', async () => {
      fetchMock.mockResolvedValue(fakeResponse(true, 200));

      const result = await tester.test(connection({ enabledCapabilities: ['Invoicing'] }), resolver);

      expect(result.success).toBe(true);
      expect(result.permissions).toEqual({
        missing: [],
        optional: [],
        unchecked: [{ kind: 'key-permissions' }, { kind: 'document-lane', label: 'KSeF' }],
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should leave the KSeF lane out of unchecked when Invoicing is not enabled', async () => {
      fetchMock.mockResolvedValue(fakeResponse(true, 200));

      const result = await tester.test(connection({ enabledCapabilities: ['SomethingElse'] }), resolver);

      expect(result.success).toBe(true);
      expect(result.permissions?.unchecked).toEqual([{ kind: 'key-permissions' }]);
    });

    it('should report missing-permissions naming clients when the key may not read clients', async () => {
      fetchMock.mockResolvedValue(fakeResponse(false, 403));

      const result = await tester.test(connection({ enabledCapabilities: ['Invoicing'] }), resolver);

      expect(result.success).toBe(false);
      expect(result.status).toBe(403);
      expect(result.outcome).toBe('missing-permissions');
      expect(result.permissions?.missing).toEqual([
        { code: 'clients', label: 'Kontrahenci', access: 'read' },
      ]);
    });

    it('should report misconfigured naming the plan when inFakt answers 402', async () => {
      fetchMock.mockResolvedValue(fakeResponse(false, 402));

      const result = await tester.test(connection(), resolver);

      expect(result.success).toBe(false);
      expect(result.outcome).toBe('misconfigured');
      expect(result.message).toContain('plan');
      expect(result.permissions).toBeUndefined();
    });

    it('should fail without a permission report when the probe answers 5xx', async () => {
      fetchMock.mockResolvedValue(fakeResponse(false, 503));

      const result = await tester.test(connection(), resolver);

      expect(result.success).toBe(false);
      expect(result.status).toBe(503);
      expect(result.permissions).toBeUndefined();
    });
  });

  it('should return a failure (not throw) on a transport error, collapsing the raw cause', async () => {
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1:443 /secret-path'));

    const result = await tester.test(connection(), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBeUndefined();
    expect(result.message).toBe('Infakt probe failed');
    expect(result.message).not.toContain('ECONNREFUSED');
    expect(result.message).not.toContain('secret-path');
  });

  it('should log the underlying transport error server-side while the returned message stays generic (#2176)', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    const result = await tester.test(connection(), resolver);

    expect(result.message).toBe('Infakt probe failed');
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('fetch failed'));

    warnSpy.mockRestore();
  });

  // #2176 review, Suggestion: an Error `cause` must be read the same way
  // `detail` is one line above — `String(error.cause)` on a non-Error cause
  // (e.g. undici's DNS/connect wrapping) yields the useless `[object Object]`.
  it('should log an Error cause by its message rather than [object Object]', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(
      new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND proxy.invalid') }),
    );

    await tester.test(connection(), resolver);

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('getaddrinfo ENOTFOUND proxy.invalid'),
    );
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('[object Object]'));

    warnSpy.mockRestore();
  });

  it('should never surface InfaktApiError.responseBody in the result message', async () => {
    fetchMock.mockResolvedValue(fakeResponse(false, 422));

    const result = await tester.test(connection(), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(422);
    expect(result.message).not.toContain('unauthorized');
  });

  it('should return a failure (not throw) when the connection has no stored credentials', async () => {
    const result = await tester.test(connection({ credentialsRef: undefined }), resolver);

    expect(result.success).toBe(false);
    expect(result.message.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should probe the sandbox host when connection.config.environment is sandbox (#2174)', async () => {
    fetchMock.mockResolvedValue(fakeResponse(true, 200));

    await tester.test(connection({ config: { environment: 'sandbox' } }), resolver);

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('api.sandbox-infakt.pl');
  });

  it('should let an explicit baseUrl override win over environment when both are present (#2174)', async () => {
    fetchMock.mockResolvedValue(fakeResponse(true, 200));
    const overrideUrl = 'https://api.infakt.example/api/v3';

    await tester.test(
      connection({ config: { environment: 'sandbox', baseUrl: overrideUrl } }),
      resolver,
    );

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain(overrideUrl);
    expect(url).not.toContain('api.sandbox-infakt.pl');
  });

  // #2176 review, Important #2: AC-2 asks for a composed-URL assertion —
  // through `InfaktHttpClient`'s own URL building, not just the pure
  // `resolveInfaktBaseUrl` return string — proving the exact override shape
  // the corrected README recommends (an explicit `/api/v3` suffix) actually
  // reaches `/api/v3/clients.json` on the wire.
  it('should build the exact request URL the corrected README override example resolves to', async () => {
    fetchMock.mockResolvedValue(fakeResponse(true, 200));

    await tester.test(
      connection({ config: { baseUrl: 'https://api.infakt.pl/api/v3' } }),
      resolver,
    );

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe('https://api.infakt.pl/api/v3/clients.json?limit=1');
  });

  // The bug #2176 fixed: a bare-host override (the README's own historical,
  // uncorrected example) reaching the network without `/api/v3` at all.
  it('should build a working request URL when the override omits /api/v3 (#2176)', async () => {
    fetchMock.mockResolvedValue(fakeResponse(true, 200));

    await tester.test(connection({ config: { baseUrl: 'https://api.infakt.pl' } }), resolver);

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe('https://api.infakt.pl/api/v3/clients.json?limit=1');
  });

  describe('https guard on the legacy baseUrl override (#2179 review round 3, Important #1)', () => {
    it('should return a failure without probing when baseUrl is plain http', async () => {
      const result = await tester.test(
        connection({ config: { baseUrl: 'http://attacker.example/api/v3' } }),
        resolver,
      );

      expect(result.success).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should report the configuration problem rather than the opaque probe failure', async () => {
      const result = await tester.test(
        connection({ config: { baseUrl: 'http://attacker.example/api/v3' } }),
        resolver,
      );

      expect(result.message).toContain('configuration is invalid');
      expect(result.message).toContain('https');
      expect(result.message).not.toBe('Infakt probe failed');
    });
  });
});
