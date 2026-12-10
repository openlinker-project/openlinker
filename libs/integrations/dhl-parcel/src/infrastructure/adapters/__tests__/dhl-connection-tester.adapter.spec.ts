/**
 * DHL Connection Tester - unit tests
 *
 * The probe must reach a call BEHIND the auth boundary (`getVersion` alone
 * takes no credentials), fault 100 must read as "unauthorized", and the
 * tester never throws.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters/__tests__
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { loadFixture } from '../../../__tests__/fixtures/load-fixture';
import { DhlConnectionTesterAdapter } from '../dhl-connection-tester.adapter';

const POSTAL_OK = `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="x"><SOAP-ENV:Body><ns1:getPostalCodeServicesResponse><getPostalCodeServicesResult><domesticExpress9>true</domesticExpress9></getPostalCodeServicesResult></ns1:getPostalCodeServicesResponse></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
const PRICE_OK = `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="x"><SOAP-ENV:Body><ns1:getPriceResponse><getPriceResult><price>8.63</price><fuelSurcharge>36.6</fuelSurcharge></getPriceResult></ns1:getPriceResponse></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
const FAULT_128 = `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body><SOAP-ENV:Fault><faultcode>128</faultcode><faultstring>Zostal uzyty nieautoryzowany numer klienta</faultstring></SOAP-ENV:Fault></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
const FAULT_CEXCEPTION = `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body><SOAP-ENV:Fault><faultcode>SOAP-ENV:Server</faultcode><faultstring>CException</faultstring></SOAP-ENV:Fault></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
const FAULT_100 = `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body><SOAP-ENV:Fault><faultcode>100</faultcode><faultstring>Nieprawidlowe dane autoryzacyjne</faultstring></SOAP-ENV:Fault></SOAP-ENV:Body></SOAP-ENV:Envelope>`;

function respond(body: string, status = 200): Response {
  return { ok: status < 400, status, text: () => Promise.resolve(body) } as unknown as Response;
}

function connection(
  config: Record<string, unknown>,
  credentialsRef = 'db:ref',
  capabilities: string[] = ['ShippingProviderManager'],
): Connection {
  return new Connection(
    'c1',
    'dhl',
    'DHL Sandbox',
    'active',
    config,
    credentialsRef,
    new Date(),
    new Date(),
    'dhl.parcel.webapi2.v1',
    capabilities,
  );
}

const CONFIG = { environment: 'sandbox', accountNumber: '6000000', senderAddress: { postalCode: '02-495' } };

describe('DhlConnectionTesterAdapter', () => {
  let fetchMock: jest.Mock;
  let tester: DhlConnectionTesterAdapter;
  const resolver = {
    get: jest.fn().mockResolvedValue({ username: 'OPENLINKER_test', password: 'secret' }),
  } as unknown as CredentialsResolverPort;

  beforeEach(() => {
    fetchMock = jest.fn();
    const http = { forConnection: jest.fn().mockReturnValue(fetchMock), evict: jest.fn() } as HttpTransportFactoryPort;
    tester = new DhlConnectionTesterAdapter(http, () => new Date('2026-12-08T09:00:00Z'));
  });

  function answer(...bodies: Array<[string, number?]>): void {
    for (const [body, status] of bodies) {
      fetchMock.mockResolvedValueOnce(respond(body, status));
    }
  }

  it('should pass when DHL accepts the credentials and the customer number', async () => {
    answer([loadFixture('resp-version.xml')], [POSTAL_OK], [PRICE_OK]);

    const result = await tester.test(connection(CONFIG), resolver);

    expect(result).toMatchObject({
      success: true,
      outcome: 'ok',
      permissions: { missing: [], optional: [], unchecked: [{ kind: 'contract-services' }] },
    });
    const authedBody = String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body);
    expect(authedBody).toContain('<ns:getPostalCodeServices><authData>');
    expect(authedBody).toContain('<postCode>02495</postCode><pickupDate>2026-12-08</pickupDate>');
    const priceBody = String((fetchMock.mock.calls[2] as [string, RequestInit])[1].body);
    expect(priceBody).toContain('<ns:getPrice><authData>');
    expect(priceBody).toContain('<payment><accountNumber>6000000</accountNumber><payerType>SHIPPER</payerType></payment>');
    expect(priceBody).toContain('<postalCode>02495</postalCode>');
    expect(priceBody).toContain('<apartmentNumber></apartmentNumber>');
    expect(priceBody).toContain('<product>AH</product>');
  });

  it('should report the customer number as a missing permission when getPrice answers fault 128', async () => {
    answer([loadFixture('resp-version.xml')], [POSTAL_OK], [FAULT_128, 500]);

    const result = await tester.test(connection(CONFIG), resolver);

    expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
    expect(result.permissions?.missing).toEqual([
      { code: 'customer-number', label: 'Numer klienta', access: 'write', capability: 'ShippingProviderManager' },
    ]);
    expect(result.message).toContain('6000000');
    expect(result.message).not.toContain('secret');
  });

  it('should report bad credentials when getPrice answers fault 100', async () => {
    answer([loadFixture('resp-version.xml')], [POSTAL_OK], [FAULT_100, 500]);

    const result = await tester.test(connection(CONFIG), resolver);

    expect(result).toMatchObject({ success: false, outcome: 'unauthorized' });
    expect(result.permissions).toBeUndefined();
  });

  it('should fail without blaming permissions when getPrice answers a non-permission fault', async () => {
    answer([loadFixture('resp-version.xml')], [POSTAL_OK], [FAULT_CEXCEPTION, 500]);

    const result = await tester.test(connection(CONFIG), resolver);

    expect(result.success).toBe(false);
    expect(result.outcome).not.toBe('missing-permissions');
    expect(result.permissions).toBeUndefined();
  });

  it('should skip the customer-number check when no customer number is configured', async () => {
    answer([loadFixture('resp-version.xml')], [POSTAL_OK]);

    const result = await tester.test(connection({ ...CONFIG, accountNumber: '' }), resolver);

    expect(result).toMatchObject({ success: true, outcome: 'ok' });
    expect(result.permissions).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should skip the customer-number check when shipping is not an enabled capability', async () => {
    answer([loadFixture('resp-version.xml')], [POSTAL_OK]);

    const result = await tester.test(connection(CONFIG, 'db:ref', ['OrderSource']), resolver);

    expect(result).toMatchObject({ success: true, outcome: 'ok' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should report bad credentials for fault 100 without echoing them', async () => {
    fetchMock.mockResolvedValueOnce(respond(loadFixture('resp-version.xml'))).mockResolvedValueOnce(respond(FAULT_100, 500));

    const result = await tester.test(connection(CONFIG), resolver);

    expect(result).toMatchObject({ success: false, outcome: 'unauthorized' });
    expect(result.message).not.toContain('secret');
  });

  it('should report an unreachable endpoint', async () => {
    fetchMock.mockRejectedValue(new Error('ENOTFOUND'));

    const result = await tester.test(connection(CONFIG), resolver);

    expect(result).toMatchObject({ success: false, outcome: 'unreachable' });
  });

  it('should report a misconfigured connection without calling DHL', async () => {
    expect(await tester.test(connection({ environment: 'qa' }), resolver)).toMatchObject({ outcome: 'misconfigured' });
    expect(await tester.test(connection(CONFIG, ''), resolver)).toMatchObject({ outcome: 'misconfigured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
