/**
 * KSeF connection tester specs — validation branches + handshake delegation.
 *
 * The actual `challenge → submit → poll → redeem` sequence (real crypto/HTTP
 * wiring) is already covered by `ksef-auth-handshake.service.spec.ts` (unit,
 * `FakeKsefHttpClient`) and `ksef-auth-handshake.int-spec.ts` (real sandbox).
 * This spec mocks `createKsefHttpClient` so it can focus on the tester's own
 * logic: config/credential validation short-circuits, and mapping the
 * handshake's outcome (or thrown exception) onto `ConnectionTestResult`.
 *
 * @module libs/integrations/ksef/src/infrastructure/adapters
 */
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { KsefConnectionTesterAdapter } from '../ksef-connection-tester.adapter';
import { KsefApiException } from '../../../domain/exceptions/ksef-api.exception';
import { KsefAuthenticationException } from '../../../domain/exceptions/ksef-authentication.exception';
import { KsefNetworkException } from '../../../domain/exceptions/ksef-network.exception';
import { KsefPermissionDeniedException } from '../../../domain/exceptions/ksef-permission-denied.exception';
import { KsefConfigException } from '../../../domain/exceptions/ksef-config.exception';
import { KsefSessionCryptoException } from '../../../domain/exceptions/ksef-session-crypto.exception';
import * as httpClientFactory from '../../http/ksef-http-client.factory';

jest.mock('../../http/ksef-http-client.factory');

/** The connection-bound transport `forConnection` hands back (#1810). */
const boundFetch = jest.fn();
const http: jest.Mocked<HttpTransportFactoryPort> = {
  forConnection: jest.fn().mockReturnValue(boundFetch),
  evict: jest.fn(),
};

const SELLER_CONFIG = {
  nip: '1234567890',
  name: 'Acme Sp. z o.o.',
  address: {
    line1: 'ul. Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
    countryIso2: 'PL',
  },
};

function connection(
  opts: { config?: Record<string, unknown>; credentialsRef?: string; enabledCapabilities?: string[] } = {},
): Connection {
  return new Connection(
    'conn-1',
    'ksef',
    'KSeF',
    'active',
    opts.config ?? { env: 'test', seller: SELLER_CONFIG },
    opts.credentialsRef ?? 'ref:ksef',
    new Date(),
    new Date(),
    undefined,
    opts.enabledCapabilities ?? [],
  );
}

/** A grants query that confirms both permissions the tester needs. */
const grantsBoth = (): jest.Mock =>
  jest.fn().mockResolvedValue({
    data: { permissions: [{ permissionScope: 'InvoiceWrite' }, { permissionScope: 'InvoiceRead' }], hasMore: false },
  });

function resolver(map: Record<string, unknown>): CredentialsResolverPort {
  return {
    get: <T>(ref: string): Promise<T> => {
      if (!(ref in map)) {
        return Promise.reject(new Error(`no secret for ${ref}`));
      }
      return Promise.resolve(map[ref] as T);
    },
  };
}

describe('KsefConnectionTesterAdapter', () => {
  const createKsefHttpClientMock = httpClientFactory.createKsefHttpClient as jest.MockedFunction<
    typeof httpClientFactory.createKsefHttpClient
  >;

  beforeEach(() => {
    createKsefHttpClientMock.mockReset();
    http.forConnection.mockClear();
  });

  it('should fail fast when the connection has no valid environment', async () => {
    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection({ config: { seller: SELLER_CONFIG } }),
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'tok' } }),
    );
    expect(result).toMatchObject({ success: false, message: expect.stringContaining('environment') });
    expect(createKsefHttpClientMock).not.toHaveBeenCalled();
  });

  it('should fail fast when the connection has no stored credentials', async () => {
    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(connection({ credentialsRef: '' }), resolver({}));
    expect(result).toMatchObject({
      success: false,
      message: 'Connection has no stored credentials',
    });
  });

  it('should fail fast when credentials are missing authType or secret', async () => {
    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(connection(), resolver({ 'ref:ksef': { authType: 'ksef-token' } }));
    expect(result).toMatchObject({ success: false, message: expect.stringContaining('authType') });
  });

  it('should report qualified-seal as not yet supported, without attempting a handshake', async () => {
    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection(),
      resolver({ 'ref:ksef': { authType: 'qualified-seal', secret: 'cert-ref' } }),
    );
    expect(result).toMatchObject({
      success: false,
      message: expect.stringContaining('qualified-seal'),
    });
    expect(createKsefHttpClientMock).not.toHaveBeenCalled();
  });

  it('should fail fast when the seller NIP is missing (no session context identifier)', async () => {
    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection({ config: { env: 'test' } }),
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'tok' } }),
    );
    expect(result).toMatchObject({ success: false, message: expect.stringContaining('seller NIP') });
  });

  it('should report success when the handshake authenticates', async () => {
    const authenticate = jest.fn().mockResolvedValue({
      accessToken: 'acc',
      refreshToken: 'ref',
      accessTokenExpiresAt: new Date(),
    });
    createKsefHttpClientMock.mockReturnValue({
      httpClient: { post: grantsBoth() } as never,
      publicKeyCache: {} as never,
      handshake: { authenticate } as never,
    });

    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection(),
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'super-secret-token' } }),
    );

    expect(result.success).toBe(true);
    expect(result.message).toContain('authenticated');
    expect(authenticate).toHaveBeenCalledWith({
      authType: 'ksef-token',
      token: 'super-secret-token',
      contextNip: '1234567890',
    });
  });

  describe('permission check (DEF-17, #4459)', () => {
    function withClient(client: { get?: jest.Mock; post?: jest.Mock }): KsefConnectionTesterAdapter {
      createKsefHttpClientMock.mockReturnValue({
        httpClient: client as never,
        publicKeyCache: {} as never,
        handshake: { authenticate: jest.fn().mockResolvedValue({}) } as never,
      });
      return new KsefConnectionTesterAdapter(http);
    }
    const creds = resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 't' } });
    const tokenCreds = resolver({
      'ref:ksef': { authType: 'ksef-token', secret: '20261022-EC-AAAA-BBBB-51|nip-1234563218|secret' },
    });
    const perm = (code: string): { code: string; rawCode: string; displayName: string } => ({
      code,
      rawCode: code,
      displayName: code,
    });

    describe("from the token's own status (rev2)", () => {
      it('should succeed when the token holds every needed permission', async () => {
        const get = jest.fn().mockResolvedValue({
          data: { requestedPermissions: [perm('InvoiceRead'), perm('InvoiceWrite')] },
        });
        const post = jest.fn();

        const result = await withClient({ get, post }).test(connection(), tokenCreds);

        expect(result).toMatchObject({
          success: true,
          permissions: { missing: [], optional: [], unchecked: [] },
        });
        expect(get).toHaveBeenCalledWith('/tokens/rev2/20261022-EC-AAAA-BBBB-51', expect.anything());
        expect(post).not.toHaveBeenCalled();
      });

      it('should fail with missing-permissions naming each one when the token lacks both', async () => {
        const get = jest.fn().mockResolvedValue({ data: { requestedPermissions: [perm('CredentialsRead')] } });

        const result = await withClient({ get }).test(connection({ enabledCapabilities: ['Invoicing'] }), tokenCreds);

        expect(result.success).toBe(false);
        expect(result.outcome).toBe('missing-permissions');
        expect(result.permissions?.missing).toEqual([
          { code: 'InvoiceWrite', label: 'Wystawianie faktur', access: 'write', capability: 'Invoicing' },
          { code: 'InvoiceRead', label: 'Przeglądanie faktur', access: 'read', capability: 'Invoicing' },
        ]);
        expect(result.message).toContain('generate a new token');
      });

      it('should fail when only InvoiceRead is missing', async () => {
        const get = jest.fn().mockResolvedValue({ data: { requestedPermissions: [perm('InvoiceWrite')] } });

        const result = await withClient({ get }).test(connection({ enabledCapabilities: ['Invoicing'] }), tokenCreds);

        expect(result.outcome).toBe('missing-permissions');
        expect(result.permissions?.missing.map((m) => m.code)).toEqual(['InvoiceRead']);
      });

      it('should fail a connection with no recorded capabilities that lacks InvoiceWrite (#4539)', async () => {
        // KSeF does only invoicing, so a legacy connection with an empty list
        // needs the permission as much as one that records Invoicing.
        const get = jest.fn().mockResolvedValue({ data: { requestedPermissions: [perm('InvoiceRead')] } });

        const result = await withClient({ get }).test(connection({ enabledCapabilities: [] }), tokenCreds);

        expect(result.outcome).toBe('missing-permissions');
        expect(result.permissions?.missing.map((m) => m.code)).toEqual(['InvoiceWrite']);
        expect(result.permissions?.optional).toEqual([]);
      });

      it('should not require the permissions when Invoicing is not enabled on the connection', async () => {
        const get = jest.fn().mockResolvedValue({ data: { requestedPermissions: [] } });

        const result = await withClient({ get }).test(
          connection({ enabledCapabilities: ['RegulatoryRecordLocator'] }),
          tokenCreds,
        );

        expect(result).toMatchObject({ success: true, permissions: { missing: [] } });
      });

      it('should fall back to the grants query when KSeF refuses the status read', async () => {
        const get = jest.fn().mockRejectedValue(new KsefApiException('not found', 404));
        const post = grantsBoth();

        const result = await withClient({ get, post }).test(connection(), tokenCreds);

        expect(result).toMatchObject({ success: true, permissions: { missing: [], unchecked: [] } });
        expect(post).toHaveBeenCalled();
      });

      it('should fail the whole test, not report a missing permission, when the status read hits an outage', async () => {
        const get = jest.fn().mockRejectedValue(new KsefNetworkException('KSeF network error: reset', 'u'));
        const post = jest.fn();

        const result = await withClient({ get, post }).test(connection(), tokenCreds);

        expect(result.success).toBe(false);
        expect(result.outcome).not.toBe('missing-permissions');
        expect(result.permissions).toBeUndefined();
        expect(post).not.toHaveBeenCalled();
      });
    });

    describe('from the grants query (secret with no reference)', () => {
      it('should succeed when KSeF lists both permissions', async () => {
        const post = grantsBoth();

        const result = await withClient({ post }).test(connection(), creds);

        expect(result).toMatchObject({ success: true, permissions: { missing: [], unchecked: [] } });
        expect(post).toHaveBeenCalledWith(
          '/permissions/query/personal/grants',
          expect.objectContaining({ permissionTypes: ['InvoiceWrite', 'InvoiceRead'] }),
          expect.objectContaining({ idempotent: true }),
        );
      });

      it('should count an owner grant as granted', async () => {
        const post = jest.fn().mockResolvedValue({
          data: { permissions: [], ownerPermissions: ['InvoiceWrite', 'InvoiceRead'], hasMore: false },
        });

        const result = await withClient({ post }).test(connection(), creds);

        expect(result.permissions?.unchecked).toEqual([]);
      });

      it('should report unconfirmed permissions as unchecked, never missing, when the grants list is empty', async () => {
        // A token's own scope is not in the grants list: an owner's token came
        // back empty there on KSeF TEST while it issued fine.
        const post = jest.fn().mockResolvedValue({ data: { permissions: [], hasMore: false } });

        const result = await withClient({ post }).test(connection(), creds);

        expect(result.success).toBe(true);
        expect(result.permissions).toEqual({
          missing: [],
          optional: [],
          unchecked: [
            { kind: 'key-permissions', label: 'Wystawianie faktur' },
            { kind: 'key-permissions', label: 'Przeglądanie faktur' },
          ],
        });
      });

      it('should report the permissions unchecked when KSeF refuses the query', async () => {
        const post = jest.fn().mockRejectedValue(new KsefPermissionDeniedException('denied'));

        const result = await withClient({ post }).test(connection(), creds);

        expect(result.success).toBe(true);
        expect(result.permissions?.unchecked).toHaveLength(2);
      });

      it('should fail the whole test when the query hits a server error', async () => {
        const post = jest.fn().mockRejectedValue(new KsefApiException('KSeF API error (503)', 503));

        const result = await withClient({ post }).test(connection(), creds);

        expect(result).toMatchObject({ success: false, status: 503 });
        expect(result.permissions).toBeUndefined();
      });
    });
  });

  it('should probe through the connection-bound transport, not a bare fetch (#1810)', async () => {
    // Once the client stops calling `globalThis.fetch` directly its `?? globalThis.fetch`
    // default IS the bypass, so lint can no longer detect a dropped transport — only
    // this assertion can.
    createKsefHttpClientMock.mockReturnValue({
      httpClient: { post: grantsBoth() } as never,
      publicKeyCache: {} as never,
      handshake: {
        authenticate: jest.fn().mockResolvedValue({
          accessToken: 'acc',
          refreshToken: 'ref',
          accessTokenExpiresAt: new Date(),
        }),
      } as never,
    });
    const conn = connection();

    await new KsefConnectionTesterAdapter(http).test(
      conn,
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'tok' } }),
    );

    // Exactly one argument — KSeF ships no manifest `defaultRateLimit`.
    expect(http.forConnection).toHaveBeenCalledWith(conn);
    expect(createKsefHttpClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ fetchImpl: boundFetch }),
    );
  });

  it('should map a live auth rejection to a failed result carrying the status code', async () => {
    const authenticate = jest
      .fn()
      .mockRejectedValue(new KsefAuthenticationException('KSeF rejected the token', 401));
    createKsefHttpClientMock.mockReturnValue({
      httpClient: {} as never,
      publicKeyCache: {} as never,
      handshake: { authenticate } as never,
    });

    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection(),
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'tok' } }),
    );

    expect(result).toEqual({
      success: false,
      status: 401,
      message: 'KSeF rejected the token',
      latencyMs: expect.any(Number),
    });
  });

  it('should never leak an unrecognised error into the operator-facing message', async () => {
    const authenticate = jest.fn().mockRejectedValue(new Error('ECONNRESET at socket level'));
    createKsefHttpClientMock.mockReturnValue({
      httpClient: {} as never,
      publicKeyCache: {} as never,
      handshake: { authenticate } as never,
    });

    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection(),
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'tok' } }),
    );

    expect(result.success).toBe(false);
    expect(result.message).toBe('KSeF connection test failed');
  });

  it('should treat a config exception the same as any other test failure', async () => {
    const authenticate = jest
      .fn()
      .mockRejectedValue(new KsefConfigException('KSeF auth handshake used before wiring completed'));
    createKsefHttpClientMock.mockReturnValue({
      httpClient: {} as never,
      publicKeyCache: {} as never,
      handshake: { authenticate } as never,
    });

    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection(),
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'tok' } }),
    );

    expect(result).toMatchObject({
      success: false,
      message: 'KSeF auth handshake used before wiring completed',
    });
  });

  it('should surface a session-crypto failure (cert fetch/validation, RSA wrap) instead of the generic fallback', async () => {
    const authenticate = jest
      .fn()
      .mockRejectedValue(
        new KsefSessionCryptoException('No valid MF public-key certificate for usage KsefTokenEncryption', 'CERT_NOT_FOUND'),
      );
    createKsefHttpClientMock.mockReturnValue({
      httpClient: {} as never,
      publicKeyCache: {} as never,
      handshake: { authenticate } as never,
    });

    const adapter = new KsefConnectionTesterAdapter(http);
    const result = await adapter.test(
      connection(),
      resolver({ 'ref:ksef': { authType: 'ksef-token', secret: 'tok' } }),
    );

    expect(result).toMatchObject({
      success: false,
      message: 'No valid MF public-key certificate for usage KsefTokenEncryption',
    });
  });
});
