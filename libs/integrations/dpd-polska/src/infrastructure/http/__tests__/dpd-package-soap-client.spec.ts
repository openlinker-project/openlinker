/**
 * DPD PackageObjServices SOAP Client - unit tests (#831)
 *
 * Hand-built SOAP replies shaped after the public DPDPackageObjServices
 * WSDL/XSD; not recorded from the DPD demo host. Covers the envelope
 * (element order, escaping, auth), parsing incl. the single-element array
 * collapse, fault mapping, and the read-retries / write-never-retries split.
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/http
 */
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import { RateLimitAbortedError } from '@openlinker/shared/rate-limit';
import { DpdNetworkException } from '../../../domain/exceptions/dpd-network.exception';
import { DpdUnauthorizedException } from '../../../domain/exceptions/dpd-unauthorized.exception';
import { DpdPackageSoapClient } from '../dpd-package-soap-client';

const ENDPOINT = 'https://dpdservicesdemo.dpd.com.pl/DPDPackageObjServicesService/DPDPackageObjServices';
const AUTH = { login: 'test', password: 'p&<w>', masterFid: '1495' };

function reply(body: string, status = 200): Response {
  return { ok: status < 400, status, text: () => Promise.resolve(body) } as unknown as Response;
}

function envelope(inner: string): string {
  return `<?xml version="1.0"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>${inner}</S:Body></S:Envelope>`;
}

const AVAILABILITY = envelope(
  `<ns2:getCourierOrderAvailabilityV1Response xmlns:ns2="http://dpdservices.dpd.com.pl/"><return><ranges><offset>180</offset><range>14:00-17:00</range></ranges><status>OK</status></return></ns2:getCourierOrderAvailabilityV1Response>`,
);
const PICKUP_OK = envelope(
  `<ns2:packagesPickupCallV4Response xmlns:ns2="http://dpdservices.dpd.com.pl/"><return><checkSum>-482913</checkSum><orderNumber>0012345</orderNumber><statusInfo><status>OK</status></statusInfo></return></ns2:packagesPickupCallV4Response>`,
);
const FAULT = (text: string): string =>
  envelope(`<S:Fault><faultcode>S:Server</faultcode><faultstring>${text}</faultstring></S:Fault>`);

describe('DpdPackageSoapClient', () => {
  let fetchMock: jest.Mock;
  let client: DpdPackageSoapClient;

  beforeEach(() => {
    fetchMock = jest.fn();
    client = new DpdPackageSoapClient(ENDPOINT, AUTH, fetchMock as unknown as typeof fetch, 1);
  });

  it('should send the availability envelope with escaped auth and parse a single range as a list', async () => {
    fetchMock.mockResolvedValue(reply(AVAILABILITY));

    const result = await client.getCourierOrderAvailability({ countryCode: 'PL', zipCode: '02274' });

    expect(result).toEqual({ ranges: [{ offset: '180', range: '14:00-17:00' }], status: 'OK' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(ENDPOINT);
    expect(init.body).toContain(
      '<dpd:getCourierOrderAvailabilityV1><senderPlaceV1><countryCode>PL</countryCode><zipCode>02274</zipCode></senderPlaceV1>' +
        '<authDataV1><login>test</login><masterFid>1495</masterFid><password>p&amp;&lt;w&gt;</password></authDataV1>',
    );
  });

  it('should keep the order number as text and nest the pickup params in order', async () => {
    fetchMock.mockResolvedValue(reply(PICKUP_OK));

    const result = await client.packagesPickupCall({
      operationType: 'CANCEL',
      orderNumber: '0012345',
      checkSum: undefined,
    });

    expect(result).toEqual({ checkSum: '-482913', orderNumber: '0012345', statusInfo: { status: 'OK' } });
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].body).toContain(
      '<dpdPickupParamsV3><operationType>CANCEL</operationType><orderNumber>0012345</orderNumber></dpdPickupParamsV3>',
    );
  });

  it('should retry a transient availability failure', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET')).mockResolvedValueOnce(reply(AVAILABILITY));

    await expect(client.getCourierOrderAvailability({ countryCode: 'PL', zipCode: '02274' })).resolves.toMatchObject({
      status: 'OK',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should never resend a pickup call and report the outcome as unknown', async () => {
    fetchMock.mockResolvedValue(reply('<html>Bad gateway</html>', 502));

    await expect(client.packagesPickupCall({ operationType: 'INSERT' })).rejects.toBeInstanceOf(DpdNetworkException);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('should pass a rate-limit wait error through unchanged when a pickup call never left the queue', async () => {
    const notSent = new RateLimitAbortedError();
    fetchMock.mockRejectedValue(notSent);

    await expect(client.packagesPickupCall({ operationType: 'INSERT' })).rejects.toBe(notSent);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('should pass a rate-limit wait error through unchanged when an availability read never left the queue', async () => {
    const notSent = new RateLimitAbortedError();
    fetchMock.mockRejectedValue(notSent);

    await expect(
      client.getCourierOrderAvailability({ countryCode: 'PL', zipCode: '02274' }),
    ).rejects.toBe(notSent);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('should map an auth fault to DpdUnauthorizedException and any other fault to a refusal', async () => {
    fetchMock.mockResolvedValueOnce(reply(FAULT('Access denied to secured webserwis method'), 500));
    await expect(client.packagesPickupCall({ operationType: 'INSERT' })).rejects.toBeInstanceOf(
      DpdUnauthorizedException,
    );

    fetchMock.mockResolvedValueOnce(reply(FAULT('Pickup date in the past'), 500));
    const error = await client.packagesPickupCall({ operationType: 'INSERT' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ShippingProviderRejectionException);
    expect(error).toMatchObject({ providerCode: 'pickup.refused', message: expect.stringContaining('in the past') });
  });
});
