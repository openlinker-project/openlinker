/**
 * DHL SOAP Client - unit tests
 *
 * Envelope + header construction (one environment value drives both URL and
 * namespace), `authData` placement, fault-code mapping to typed exceptions,
 * the never-retry rule for `createShipments`, and that credentials never leak
 * into an exception message. Responses are the recorded sandbox fixtures.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/http/__tests__
 */
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import { RateLimitAbortedError } from '@openlinker/shared/rate-limit';
import { loadFixture } from '../../../__tests__/fixtures/load-fixture';
import { DhlAmbiguousWriteException } from '../../../domain/exceptions/dhl-ambiguous-write.exception';
import { DhlNetworkException } from '../../../domain/exceptions/dhl-network.exception';
import {
  DhlCourierOrderValidationException,
  DhlMissingParameterException,
  DhlNotFoundException,
  DhlNothingToReportException,
  DhlShipmentValidationException,
  DhlSoapFaultException,
} from '../../../domain/exceptions/dhl-soap-fault.exception';
import { DhlUnauthorizedException } from '../../../domain/exceptions/dhl-unauthorized.exception';
import { DhlEnvironmentValues, type DhlEnvironment } from '../../../domain/types/dhl-config.types';
import { DhlSoapClient } from '../dhl-soap-client';
import { getDhlEndpoint } from '../dhl-endpoints';
import { buildDhlEnvelope, el, escapeXml } from '../dhl-xml';

const CREDS = { username: 'OPENLINKER_test', password: 's3cr&t<pw>' };
const SANDBOX = 'https://sandbox.dhl24.com.pl/webapi2/provider/service.html?ws=1';
const PRODUCTION = 'https://dhl24.com.pl/webapi2/provider/service.html?ws=1';

function respond(body: string, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, text: () => Promise.resolve(body) } as unknown as Response;
}

function fault(code: string, text: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body><SOAP-ENV:Fault><faultcode>${code}</faultcode><faultstring>${text}</faultstring></SOAP-ENV:Fault></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
}

function makeClient(environment: DhlEnvironment = 'sandbox'): { client: DhlSoapClient; fetchMock: jest.Mock } {
  const fetchMock = jest.fn();
  const client = new DhlSoapClient(
    environment,
    CREDS,
    { initialDelayMs: 1, maxRetries: 2 },
    fetchMock as unknown as typeof fetch,
  );
  return { client, fetchMock };
}

function sentRequest(fetchMock: jest.Mock): { url: string; body: string; soapAction: string } {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  const headers = init.headers as Record<string, string>;
  return { url, body: String(init.body), soapAction: headers.SOAPAction };
}

describe('dhl-xml', () => {
  it('should escape XML special characters', () => {
    expect(escapeXml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&apos;');
  });

  it('should omit an element whose value is absent', () => {
    expect(el('x', undefined)).toBe('');
    expect(el('x', '')).toBe('');
    expect(el('x', 0)).toBe('<x>0</x>');
  });

  it('should prefix only the method element with the namespace', () => {
    const envelope = buildDhlEnvelope(SANDBOX, 'getVersion', '<child>1</child>');
    expect(envelope).toContain(`xmlns:ns="${escapeXml(SANDBOX)}"`);
    expect(envelope).toContain('<ns:getVersion><child>1</child></ns:getVersion>');
  });
});

describe('getDhlEndpoint', () => {
  it.each(DhlEnvironmentValues)('should derive URL and namespace from the same value for %s', (env) => {
    const { url, namespace } = getDhlEndpoint(env);
    expect(namespace).toBe(url);
  });

  it('should point each environment at its own host', () => {
    expect(getDhlEndpoint('sandbox').url).toBe(SANDBOX);
    expect(getDhlEndpoint('production').url).toBe(PRODUCTION);
  });
});

describe('DhlSoapClient', () => {
  it.each([
    ['sandbox', SANDBOX],
    ['production', PRODUCTION],
  ] as const)('should never mix environments: URL, namespace and SOAPAction all match for %s', async (env, expected) => {
    const { client, fetchMock } = makeClient(env);
    fetchMock.mockResolvedValue(respond(loadFixture('resp-version.xml')));

    await client.call('getVersion', '', { auth: 'none' });

    const { url, body, soapAction } = sentRequest(fetchMock);
    expect(url).toBe(expected);
    expect(soapAction).toBe(`"${expected}#getVersion"`);
    expect(body).toContain(`xmlns:ns="${escapeXml(expected)}"`);
    const other = env === 'sandbox' ? PRODUCTION : SANDBOX;
    expect(body).not.toContain(escapeXml(other));
  });

  it('should send text/xml and return the parsed result element', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(loadFixture('resp-version.xml')));

    const result = await client.call<string>('getVersion', '', { auth: 'none' });

    expect(result).toBe('4.20.69 - serwer testowy');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('text/xml; charset=utf-8');
  });

  it('should put escaped authData as the first child of the method element by default', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(loadFixture('resp-track-90041425303.xml')));

    await client.call('getTrackAndTraceInfo', '<shipmentId>90041425303</shipmentId>');

    expect(sentRequest(fetchMock).body).toContain(
      '<ns:getTrackAndTraceInfo><authData><username>OPENLINKER_test</username>' +
        '<password>s3cr&amp;t&lt;pw&gt;</password></authData><shipmentId>90041425303</shipmentId>',
    );
  });

  it('should put authData inside the wrapper element for getPnp', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(loadFixture('resp-pnp-ALL.xml')));

    await client.call('getPnp', '<date>2026-12-08</date><type>ALL</type>', { auth: { wrapper: 'pnpRequest' } });

    expect(sentRequest(fetchMock).body).toContain(
      '<ns:getPnp><pnpRequest><authData><username>OPENLINKER_test</username>',
    );
    expect(sentRequest(fetchMock).body).toContain('</authData><date>2026-12-08</date><type>ALL</type></pnpRequest></ns:getPnp>');
  });

  it('should send no authData for getVersion', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(loadFixture('resp-version.xml')));

    await client.call('getVersion', '', { auth: 'none' });

    expect(sentRequest(fetchMock).body).not.toContain('authData');
  });

  it('should keep digit strings as strings and list single items as arrays', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(loadFixture('resp-create-ah.xml')));

    const result = await client.call<{ item: Array<{ shipmentId: string }> }>('createShipments', '<shipments/>');

    expect(result.item).toHaveLength(1);
    expect(result.item[0].shipmentId).toBe('90041425303');
  });

  it('should map fault 100 to DhlUnauthorizedException', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(fault('100', 'Nieprawidlowe dane autoryzacyjne'), 500));

    await expect(client.call('getVersion', '')).rejects.toBeInstanceOf(DhlUnauthorizedException);
  });

  it.each([
    ['101', 'Brak wymaganego parametru', DhlMissingParameterException],
    ['106', 'Błędy walidacji przesyłki: Data nadania przesyłki jest niepoprawna', DhlShipmentValidationException],
    ['107', 'Nie znaleziono przesyłki o zadanym identyfikatorze', DhlNotFoundException],
    ['111', 'Błędy walidacji zamówienia: różne daty nadania', DhlCourierOrderValidationException],
    ['121', 'Brak przesyłek do zaraportowania', DhlNothingToReportException],
  ] as const)('should map fault %s to its typed exception carrying DHL message', async (code, text, Expected) => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(fault(code, text), 500));

    const error = await client.call('getLabels', '').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Expected);
    expect(error).toBeInstanceOf(ShippingProviderRejectionException);
    const typed = error as DhlSoapFaultException;
    expect(typed.faultCode).toBe(code);
    expect(typed.message).toBe(text);
    expect(typed.providerCode).toBe(`dhl.fault.${code}`);
    expect(typed.name).toBe(Expected.name);
  });

  it('should map an unlisted fault code to the base fault exception', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(fault('117', 'Wprowadź poprawny kod pocztowy.'), 500));

    const error = await client.call('createShipments', '').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DhlSoapFaultException);
    expect((error as DhlSoapFaultException).faultCode).toBe('117');
  });

  it('should recognise a fault on the recorded sandbox fixture', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond(loadFixture('resp-create-ah-nosap.xml'), 500));

    await expect(client.call('createShipments', '')).rejects.toBeInstanceOf(DhlShipmentValidationException);
  });

  it('should never retry createShipments after a transport failure', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockRejectedValue(new Error('socket hang up'));

    await expect(client.call('createShipments', '<shipments/>')).rejects.toBeInstanceOf(
      DhlAmbiguousWriteException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['resp-cancel.xml', 'resp-cancel-2.xml'])(
    'should read the per-item result of the recorded courier-booking cancellation %s',
    async (fixture) => {
      const { client, fetchMock } = makeClient();
      fetchMock.mockResolvedValue(respond(loadFixture(fixture)));

      const result = await client.call<{ item: { result: string }[] }>('cancelCourierBooking', '');

      expect(result.item[0].result).toBe('true');
    },
  );

  it('should pass a rate-limit wait error through unchanged when a create never left the queue', async () => {
    const { client, fetchMock } = makeClient();
    const notSent = new RateLimitAbortedError();
    fetchMock.mockRejectedValue(notSent);

    await expect(client.call('createShipments', '')).rejects.toBe(notSent);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('should retry an idempotent call after a transport failure', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(respond(loadFixture('resp-version.xml')));

    await expect(client.call('getVersion', '', { auth: 'none', idempotent: true })).resolves.toBe(
      '4.20.69 - serwer testowy',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should give up after the retry budget on a 5xx without a fault', async () => {
    const { client, fetchMock } = makeClient();
    fetchMock.mockResolvedValue(respond('<html>Bad gateway</html>', 502));

    await expect(client.call('getVersion', '', { idempotent: true })).rejects.toBeInstanceOf(DhlNetworkException);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('should not put the credentials in any exception message', async () => {
    const { client, fetchMock } = makeClient();
    const messages: string[] = [];
    for (const response of [
      respond(fault('100', 'Nieprawidlowe dane autoryzacyjne'), 500),
      respond(fault('106', 'Błędy walidacji'), 500),
      respond('<html/>', 502),
      respond('<not xml', 200),
    ]) {
      fetchMock.mockResolvedValueOnce(response);
      messages.push(String(await client.call('createShipments', '').catch((e: Error) => e.message)));
    }
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    messages.push(String(await client.call('createShipments', '').catch((e: Error) => e.message)));

    for (const message of messages) {
      expect(message).not.toContain(CREDS.username);
      expect(message).not.toContain('s3cr');
    }
  });
});
