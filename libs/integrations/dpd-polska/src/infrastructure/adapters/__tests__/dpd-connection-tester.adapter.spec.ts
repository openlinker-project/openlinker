/**
 * DPD Connection Tester Adapter Unit Tests
 *
 * Verifies the empty-body auth probe interprets DPDServices statuses correctly
 * (400 ⇒ auth OK, 401/403 ⇒ failure), gates the `X-DPD-FID` header on
 * `masterFid`, and never throws — failures become structured
 * `ConnectionTestResult` values.
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/adapters/__tests__
 */
import { DpdConnectionTesterAdapter } from '../dpd-connection-tester.adapter';
import { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

function buildConnection(
  config: Record<string, unknown>,
  enabledCapabilities: string[] = ['ShippingProviderManager'],
): Connection {
  return new Connection(
    'c1',
    'dpd',
    'DPD Sandbox',
    'active',
    config,
    'db:ref',
    new Date(),
    new Date(),
    'dpd.polska.rest.v1',
    enabledCapabilities,
  );
}

describe('DpdConnectionTesterAdapter', () => {
  const resolver: CredentialsResolverPort = {
    get: jest.fn().mockResolvedValue({ login: 'test', password: 'secret' }),
  } as unknown as CredentialsResolverPort;

  let fetchMock: jest.Mock;
  let tester: DpdConnectionTesterAdapter;

  beforeEach(() => {
    fetchMock = jest.fn();
    const http: jest.Mocked<HttpTransportFactoryPort> = {
      forConnection: jest.fn().mockReturnValue(fetchMock),
      evict: jest.fn(),
    };
    tester = new DpdConnectionTesterAdapter(http);
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('returns success when the probe is rejected at validation (HTTP 400)', async () => {
    fetchMock.mockResolvedValue({ status: 400 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.success).toBe(true);
    expect(result.status).toBe(400);
    expect(result.message).toBe('OK');
  });

  it('returns failure with status 401 when credentials are rejected', async () => {
    fetchMock.mockResolvedValue({ status: 401 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(401);
    expect(result.message).toContain('401');
  });

  it('returns failure for an unexpected status', async () => {
    fetchMock.mockResolvedValue({ status: 500 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(500);
  });

  function firstCall(): [string, RequestInit] {
    return fetchMock.mock.calls[0] as [string, RequestInit];
  }

  it('sends the X-DPD-FID header when masterFid is set', async () => {
    fetchMock.mockResolvedValue({ status: 400 } as Response);

    await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    const headers = firstCall()[1].headers as Record<string, string>;
    expect(headers['X-DPD-FID']).toBe('1495');
    expect(headers.Authorization).toMatch(/^Basic /);
  });

  it('omits the X-DPD-FID header when masterFid is absent', async () => {
    fetchMock.mockResolvedValue({ status: 400 } as Response);

    await tester.test(buildConnection({ environment: 'sandbox' }), resolver);

    const headers = firstCall()[1].headers as Record<string, string>;
    expect(headers['X-DPD-FID']).toBeUndefined();
  });

  it('targets the sandbox host for a sandbox connection', async () => {
    fetchMock.mockResolvedValue({ status: 400 } as Response);

    await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(firstCall()[0]).toBe(
      'https://dpdservicesdemo.dpd.com.pl/public/shipment/v1/generatePackagesNumbers',
    );
  });

  it('fails without throwing on a network error', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.success).toBe(false);
    expect(result.message).toContain('network down');
  });

  it('fails when the environment is missing', async () => {
    const result = await tester.test(buildConnection({ masterFid: '1495' }), resolver);

    expect(result.success).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('should report every permission granted and list the unchecked ones when both probes pass', async () => {
    fetchMock.mockResolvedValueOnce({ status: 400 } as Response).mockResolvedValueOnce({ status: 200 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.success).toBe(true);
    expect(result.permissions).toEqual({
      missing: [],
      optional: [],
      unchecked: [{ kind: 'payer-id', label: 'FID' }, { kind: 'contract-services' }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [pointsUrl, pointsInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(pointsUrl).toBe('https://dpdservicesdemo.dpd.com.pl/public/appservices/v1/findPoints');
    expect((pointsInit.headers as Record<string, string>)['X-DPD-FID']).toBe('1495');
  });

  it('should fail with missing-permissions naming appservices when findPoints answers 403', async () => {
    fetchMock.mockResolvedValueOnce({ status: 400 } as Response).mockResolvedValueOnce({ status: 403 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('missing-permissions');
    expect(result.permissions?.missing).toEqual([
      {
        code: 'appservices',
        label: 'Punkty odbioru (appservices)',
        access: 'read',
        capability: 'ShippingProviderManager',
      },
    ]);
  });

  it('should keep the credentials failure and skip the permission probe when DPD answers 401', async () => {
    fetchMock.mockResolvedValue({ status: 401 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.outcome).toBeUndefined();
    expect(result.permissions).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('should report the missing master FID as misconfigured when a 401 follows a call without X-DPD-FID', async () => {
    fetchMock.mockResolvedValue({ status: 401 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', payerFid: '1495' }), resolver);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('misconfigured');
    expect(result.message).toContain('X-DPD-FID');
    expect(result.message).toContain('masterFid');
  });

  it('should fail the test rather than report a missing permission when findPoints answers 5xx', async () => {
    fetchMock.mockResolvedValueOnce({ status: 400 } as Response).mockResolvedValueOnce({ status: 502 } as Response);

    const result = await tester.test(buildConnection({ environment: 'sandbox', masterFid: '1495' }), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(502);
    expect(result.permissions).toBeUndefined();
  });

  it('should not require appservices when ShippingProviderManager is not enabled', async () => {
    fetchMock.mockResolvedValueOnce({ status: 400 } as Response).mockResolvedValueOnce({ status: 403 } as Response);

    const result = await tester.test(
      buildConnection({ environment: 'sandbox', masterFid: '1495' }, ['SomeOtherCapability']),
      resolver,
    );

    expect(result.success).toBe(true);
    expect(result.permissions?.missing).toEqual([]);
  });
});
