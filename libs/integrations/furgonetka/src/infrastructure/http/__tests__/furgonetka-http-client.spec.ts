/**
 * FurgonetkaHttpClient - unit tests
 *
 * Header rules measured on the sandbox (Content-Type only with a body,
 * optional X-Company-Id), the 401 split between a dead token and a company
 * mismatch, and the error mapping.
 */
import { RateLimitAbortedError } from '@openlinker/shared/rate-limit';
import { FurgonetkaAmbiguousWriteException } from '../../../domain/exceptions/furgonetka-ambiguous-write.exception';
import { FurgonetkaApiException } from '../../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaCompanyMismatchException } from '../../../domain/exceptions/furgonetka-company-mismatch.exception';
import { FurgonetkaNetworkException } from '../../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaRateLimitException } from '../../../domain/exceptions/furgonetka-rate-limit.exception';
import { FurgonetkaUnauthorizedException } from '../../../domain/exceptions/furgonetka-unauthorized.exception';
import { FurgonetkaHttpClient, type FurgonetkaTokenSource } from '../furgonetka-http-client';

const BASE = 'https://api.sandbox.furgonetka.pl';
const MEDIA = 'application/vnd.furgonetka.v1+json';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function tokens(): jest.Mocked<FurgonetkaTokenSource> {
  return {
    get: jest.fn().mockResolvedValue('t1'),
    renewAfterRejection: jest.fn().mockResolvedValue('t2'),
  };
}

function sent(fetchImpl: jest.Mock, call = 0): { url: string; init: RequestInit; headers: Record<string, string> } {
  const [url, init] = fetchImpl.mock.calls[call] as [string, RequestInit];
  return { url, init, headers: init.headers as Record<string, string> };
}

const ACCESS_DENIED = { code: 'access_denied', message: 'Access denied', details: '' };
const COMPANY_DENIED = { code: 'access_denied', message: 'Error company authentication', details: '' };

describe('FurgonetkaHttpClient', () => {
  it('should send Accept and the bearer but no Content-Type on a bodiless GET', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json({ services: [] }));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    await expect(client.get('/account/services')).resolves.toEqual({ services: [] });

    const { url, init, headers } = sent(fetchImpl);
    expect(url).toBe(`${BASE}/account/services`);
    expect(init.method).toBe('GET');
    expect(headers.Accept).toBe(MEDIA);
    expect(headers.Authorization).toBe('Bearer t1');
    expect(headers['Content-Type']).toBeUndefined();
    expect(headers['X-Company-Id']).toBeUndefined();
    expect(init.body).toBeUndefined();
  });

  it('should send the vendor Content-Type with a body and the company header when configured', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json({ package_id: '22112526' }));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, 524123);

    await client.post('/packages', { service_id: 1 });

    const { init, headers } = sent(fetchImpl);
    expect(headers['Content-Type']).toBe(MEDIA);
    expect(headers['X-Company-Id']).toBe('524123');
    expect(init.body).toBe(JSON.stringify({ service_id: 1 }));
  });

  it('should refresh once after a 401 and retry with the new token', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(json(ACCESS_DENIED, 401)).mockResolvedValueOnce(json({ ok: true }));
    const source = tokens();
    const client = new FurgonetkaHttpClient(BASE, source, fetchImpl, null);

    await expect(client.get('/account/services')).resolves.toEqual({ ok: true });

    expect(source.renewAfterRejection).toHaveBeenCalledWith('t1');
    expect(sent(fetchImpl, 1).headers.Authorization).toBe('Bearer t2');
  });

  it('should raise unauthorized when the refreshed token is refused too', async () => {
    const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(json(ACCESS_DENIED, 401)));
    const source = tokens();
    const client = new FurgonetkaHttpClient(BASE, source, fetchImpl, null);

    await expect(client.get('/account/services')).rejects.toBeInstanceOf(FurgonetkaUnauthorizedException);
    expect(source.renewAfterRejection).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('should raise a company mismatch without spending a refresh', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(COMPANY_DENIED, 401));
    const source = tokens();
    const client = new FurgonetkaHttpClient(BASE, source, fetchImpl, 999);

    const error = await client.get('/account/services').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(FurgonetkaCompanyMismatchException);
    expect(error).not.toBeInstanceOf(FurgonetkaUnauthorizedException);
    expect(source.renewAfterRejection).not.toHaveBeenCalled();
  });

  it('should parse Furgonetka errors[] into the API exception', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      json({ errors: [{ path: '/receiver/point', message: 'Wybierz poprawny punkt.', details: '', code: 'invalidPointName' }] }, 400),
    );
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    const error = (await client.post('/packages/validate', {}).catch((e: unknown) => e)) as FurgonetkaApiException;

    expect(error).toBeInstanceOf(FurgonetkaApiException);
    expect(error.statusCode).toBe(400);
    expect(error.errors).toEqual([
      { path: '/receiver/point', message: 'Wybierz poprawny punkt.', details: '', code: 'invalidPointName' },
    ]);
    expect(error.findError('invalidPointName')?.path).toBe('/receiver/point');
  });

  it('should raise a rate-limit exception carrying Retry-After', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json({}, 429, { 'Retry-After': '17' }));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    const error = (await client.get('/packages/1').catch((e: unknown) => e)) as FurgonetkaRateLimitException;

    expect(error).toBeInstanceOf(FurgonetkaRateLimitException);
    expect(error.retryAfterSeconds).toBe(17);
  });

  it('should treat a 5xx on a write not marked idempotent as ambiguous', async () => {
    const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(json({}, 502)));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    await expect(client.post('/packages', {})).rejects.toBeInstanceOf(FurgonetkaAmbiguousWriteException);
    await expect(client.put('/order-commands/u1', {})).rejects.toBeInstanceOf(FurgonetkaAmbiguousWriteException);
  });

  it('should pass a rate-limit wait error through unchanged when a create never left the queue', async () => {
    const notSent = new RateLimitAbortedError();
    const fetchImpl = jest.fn().mockRejectedValue(notSent);
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    await expect(client.post('/packages', {})).rejects.toBe(notSent);
  });

  it('should treat a 5xx on an idempotent call as a plain API error', async () => {
    const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(json({}, 503)));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    const read = await client.get('/packages/1').catch((e: unknown) => e);
    const write = await client.post('/packages/validate', {}, { idempotent: true }).catch((e: unknown) => e);

    for (const error of [read, write]) {
      expect(error).toBeInstanceOf(FurgonetkaApiException);
      expect(error).not.toBeInstanceOf(FurgonetkaAmbiguousWriteException);
    }
  });

  it('should treat a lost answer as ambiguous on a write and as a network error on a read', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('socket hang up'));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    await expect(client.post('/packages', {})).rejects.toBeInstanceOf(FurgonetkaAmbiguousWriteException);
    const read = await client.get('/packages/1').catch((e: unknown) => e);
    expect(read).toBeInstanceOf(FurgonetkaNetworkException);
    expect(read).not.toBeInstanceOf(FurgonetkaAmbiguousWriteException);
  });

  it('should expose a 204 from a binary read as an empty document', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    await expect(client.getBinary('/packages/1/label')).resolves.toEqual({
      status: 204,
      contentType: '',
      bytes: new Uint8Array(0),
    });
  });

  it('should return the bytes and content type of a PDF', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4');
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(new Response(pdf, { status: 200, headers: { 'Content-Type': 'application/pdf; charset=utf-8' } }));
    const client = new FurgonetkaHttpClient(BASE, tokens(), fetchImpl, null);

    const document = await client.postBinary('/packages/protocol', { packages: [{ id: '1' }] }, { idempotent: true });

    expect(document.status).toBe(200);
    expect(document.contentType).toBe('application/pdf; charset=utf-8');
    expect(Array.from(document.bytes)).toEqual(Array.from(pdf));
    expect(sent(fetchImpl).headers['Content-Type']).toBe(MEDIA);
  });
});
