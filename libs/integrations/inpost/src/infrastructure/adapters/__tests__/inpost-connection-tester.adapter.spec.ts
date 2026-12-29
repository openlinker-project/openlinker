/**
 * InPost Connection Tester Adapter Unit Tests (#771)
 *
 * Exercises the probe + error-translation paths so every outcome produces a
 * structured, UI-safe `ConnectionTestResult` instead of throwing — happy path,
 * auth rejection, a foreign organization, missing permissions (#4459),
 * transport failure, and an under-provisioned config.
 *
 * @module libs/integrations/inpost/src/infrastructure/adapters/__tests__
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import {
  INPOST_REQUIRED_PERMISSIONS,
  InpostConnectionTesterAdapter,
} from '../inpost-connection-tester.adapter';
import { InpostHttpClient } from '../../http/inpost-http-client';
import { InpostUnauthorizedException } from '../../../domain/exceptions/inpost-unauthorized.exception';
import { InpostNetworkException } from '../../../domain/exceptions/inpost-network.exception';
import { InpostForbiddenException } from '../../../domain/exceptions/inpost-forbidden.exception';
import type { InpostRequestOptions } from '../../http/inpost-http-client.interface';

describe('InpostConnectionTesterAdapter', () => {
  const http: jest.Mocked<HttpTransportFactoryPort> = {
    forConnection: jest.fn().mockReturnValue(jest.fn()),
    evict: jest.fn(),
  };
  const tester = new InpostConnectionTesterAdapter(http);
  const resolver: CredentialsResolverPort = {
    get: jest.fn().mockResolvedValue({ apiToken: 'token-123' }),
  } as unknown as CredentialsResolverPort;

  // Fixed timestamp (not `new Date()`) so two independent calls with the same
  // config are deep-equal — a call built for `toHaveBeenCalledWith` must match
  // the one passed to the method under test, and a live clock only agrees by
  // accident of timing (the flake this file already hit once).
  function buildConnection(
    config: Record<string, unknown>,
    enabledCapabilities: string[] = ['ShippingProviderManager'],
  ): Connection {
    return new Connection(
      'inpost_1',
      'inpost',
      'InPost ShipX',
      'active',
      config,
      'db:ref',
      new Date(0),
      new Date(0),
      'inpost.shipx.v1',
      enabledCapabilities,
    );
  }

  const validConfig = {
    environment: 'sandbox',
    organizationId: '123456',
    senderAddress: {
      email: 'magazyn@acme.pl',
      phone: '+48111222333',
      address: {
        street: 'ul. Magazynowa',
        buildingNumber: '1',
        city: 'Warszawa',
        postCode: '00-001',
        countryCode: 'PL',
      },
    },
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const ALL_SERVICES = ['inpost_locker_standard', 'inpost_courier_standard', 'inpost_courier_c2c'];

  /** Answers the org GET with `org` and the shipments GET with `shipments` (a value or an error). */
  function mockShipX(
    org: unknown,
    shipments: unknown = { items: [] },
  ): jest.SpyInstance<Promise<unknown>, [InpostRequestOptions]> {
    return jest
      .spyOn(InpostHttpClient.prototype, 'request')
      .mockImplementation((options: InpostRequestOptions) => {
        const answer = options.path.endsWith('/shipments') ? shipments : org;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer as never);
      });
  }

  it('should succeed when the organization matches and every permission is granted', async () => {
    const spy = mockShipX({ id: 123456, services: ALL_SERVICES });

    const result = await tester.test(buildConnection(validConfig), resolver);

    expect(result.success).toBe(true);
    expect(result.status).toBe(200);
    expect(result.message).toBe('OK');
    expect(typeof result.latencyMs).toBe('number');
    expect(result.permissions).toEqual({
      missing: [],
      optional: [],
      unchecked: [{ kind: 'account-balance' }],
    });
    expect(spy.mock.calls.map(([o]: [InpostRequestOptions]) => [o.method, o.path, o.query])).toEqual([
      ['GET', '/v1/organizations/123456', undefined],
      ['GET', '/v1/organizations/123456/shipments', { per_page: 1 }],
    ]);
  });

  it('should fail as misconfigured naming both ids when the token belongs to another organization', async () => {
    const spy = mockShipX({ id: 999, services: ALL_SERVICES });

    const result = await tester.test(buildConnection(validConfig), resolver);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('misconfigured');
    expect(result.message).toContain('999');
    expect(result.message).toContain('123456');
    // The shipments probe would only ask about the wrong organization.
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('should fail with missing-permissions naming each one when shipments are forbidden and a service is off', async () => {
    mockShipX(
      { id: '123456', services: ['inpost_courier_standard'] },
      new InpostForbiddenException('Access forbidden for this token'),
    );

    const result = await tester.test(buildConnection(validConfig), resolver);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('missing-permissions');
    expect(result.permissions?.missing).toEqual([
      { code: 'shipments', label: 'Przesyłki', access: 'read', capability: 'ShippingProviderManager' },
      {
        code: 'inpost_locker_standard',
        label: 'Paczkomat',
        access: 'write',
        capability: 'ShippingProviderManager',
      },
    ]);
  });

  it('should skip the service check and list contract services as unchecked when the org has no services field', async () => {
    mockShipX({ id: 123456 });

    const result = await tester.test(buildConnection(validConfig), resolver);

    expect(result.success).toBe(true);
    expect(result.permissions?.missing).toEqual([]);
    expect(result.permissions?.unchecked).toEqual([
      { kind: 'account-balance' },
      { kind: 'contract-services' },
    ]);
  });

  it('should not require the shipping permissions when ShippingProviderManager is disabled', async () => {
    mockShipX({ id: 123456, services: [] }, new InpostForbiddenException('forbidden'));

    const result = await tester.test(buildConnection(validConfig, ['SomeOtherCapability']), resolver);

    expect(result.success).toBe(true);
    expect(result.permissions?.missing).toEqual([]);
  });

  it('should fail the whole test, not report a permission, when the shipments probe hits a transport error', async () => {
    mockShipX({ id: 123456, services: ALL_SERVICES }, new InpostNetworkException('ShipX network error'));

    const result = await tester.test(buildConnection(validConfig), resolver);

    expect(result.success).toBe(false);
    expect(result.outcome).toBeUndefined();
    expect(result.permissions).toBeUndefined();
    expect(result.message).toBe('ShipX network error');
  });

  it('should declare every service code the mapper sends as a required permission', () => {
    expect(INPOST_REQUIRED_PERMISSIONS.map((p) => p.code)).toEqual([
      'shipments',
      'inpost_locker_standard',
      'inpost_courier_standard',
    ]);
  });

  it('probes through the connection-bound transport, not a bare fetch (#1810)', async () => {
    // The whole point of the #1810 wiring: once the client no longer calls
    // `globalThis.fetch` directly, nothing but this assertion catches a
    // regression that stops threading the transport (lint sees no bare fetch).
    const fetchImpl = jest.fn();
    http.forConnection.mockClear().mockReturnValue(fetchImpl);
    mockShipX({ id: 123456, services: ALL_SERVICES });
    // Built once and reused for the call + the assertion — two separate
    // `buildConnection()` calls mint `new Date()` independently, so a
    // millisecond boundary between them flakes `toHaveBeenCalledWith`.
    const connection = buildConnection(validConfig);

    await tester.test(connection, resolver);

    // Exactly one argument — InPost ships no manifest `defaultRateLimit`.
    expect(http.forConnection).toHaveBeenCalledWith(connection);
  });

  it('should keep the unauthorized result unchanged when the token is rejected', async () => {
    jest
      .spyOn(InpostHttpClient.prototype, 'request')
      .mockRejectedValue(new InpostUnauthorizedException('token_invalid'));

    const result = await tester.test(buildConnection(validConfig), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(401);
    expect(result.message).toBe('token_invalid');
    expect(result.permissions).toBeUndefined();
  });

  it('never throws on a transport failure — maps to success:false with no status', async () => {
    jest
      .spyOn(InpostHttpClient.prototype, 'request')
      .mockRejectedValue(new InpostNetworkException('ShipX network error'));

    const result = await tester.test(buildConnection(validConfig), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBeUndefined();
    expect(result.message).toBe('ShipX network error');
  });

  it('never throws on an under-provisioned config — surfaces the config error', async () => {
    const requestSpy = jest.spyOn(InpostHttpClient.prototype, 'request');

    const result = await tester.test(buildConnection({ environment: 'sandbox' }), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain('organizationId');
    // Probe never ran — config validation short-circuited before any HTTP call.
    expect(requestSpy).not.toHaveBeenCalled();
  });
});
