import { isRequestNotSentError } from '@openlinker/shared/http';
import { RateLimitAbortedError, RateLimitTimeoutError } from '@openlinker/shared/rate-limit';

import { ShoperApiError } from '../../../domain/exceptions/shoper-api.error';
import { ShoperNetworkError } from '../../../domain/exceptions/shoper-network.error';
import { ShoperHttpClient } from '../shoper-http-client';

const TOKEN = 'secret-token-value';

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function build(fetchImpl: jest.Mock): ShoperHttpClient {
  return new ShoperHttpClient(
    { host: 'xxxxx.shoparena.pl', token: TOKEN },
    fetchImpl as unknown as typeof fetch
  );
}

describe('ShoperHttpClient', () => {
  it('should POST a JSON body with a Bearer token and never follow redirects', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, 42));

    const response = await build(fetchImpl).post<number>('/users', { email: 'a@b.pl' });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://xxxxx.shoparena.pl/webapi/rest/users');
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"email":"a@b.pl"}',
      redirect: 'manual',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    });
    expect(response.data).toBe(42);
  });

  it('should map a failed POST to ShoperApiError', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(400, { error: 'invalid_request' }));

    await expect(build(fetchImpl).post('/users', {})).rejects.toBeInstanceOf(ShoperApiError);
  });

  it('should PUT a JSON body with a Bearer token and never follow redirects', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { ok: true }));

    await build(fetchImpl).put('/product-stocks/181', { stock: 5 });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://xxxxx.shoparena.pl/webapi/rest/product-stocks/181');
    expect(init).toMatchObject({
      method: 'PUT',
      body: '{"stock":5}',
      redirect: 'manual',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    });
  });

  it('should map a failed PUT to ShoperApiError', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(jsonResponse(404, { error: 'invalid_request' }));

    await expect(build(fetchImpl).put('/product-stocks/1', { stock: 1 })).rejects.toBeInstanceOf(
      ShoperApiError,
    );
  });

  it('should GET the API URL with a Bearer token and never follow redirects', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { ok: true }));

    const response = await build(fetchImpl).get<{ ok: boolean }>('/application-config');

    expect(response).toEqual({ status: 200, data: { ok: true } });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://xxxxx.shoparena.pl/webapi/rest/application-config',
      expect.objectContaining({
        method: 'GET',
        redirect: 'manual',
        headers: expect.objectContaining({ Authorization: `Bearer ${TOKEN}` }),
      })
    );
  });

  it('should percent-encode query keys and values, keeping Shoper bracket keys intact', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, {}));

    await build(fetchImpl).get('/product-stocks', {
      'filters[product_id]': '93',
      order: 'stock_id ASC',
      limit: 50,
    });

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://xxxxx.shoparena.pl/webapi/rest/product-stocks?filters%5Bproduct_id%5D=93&order=stock_id%20ASC&limit=50',
      expect.anything(),
    );
  });

  it('should not append a query string when there is none', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, {}));

    await build(fetchImpl).get('/products', {});

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://xxxxx.shoparena.pl/webapi/rest/products',
      expect.anything(),
    );
  });

  it('should map a 401 to ShoperApiError carrying the shop error code', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse(401, {
        error: 'unauthorized_client',
        error_description: 'Provided access token is invalid',
      })
    );

    const error = await build(fetchImpl)
      .get('/x')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ShoperApiError);
    expect(error).toMatchObject({ statusCode: 401, errorCode: 'unauthorized_client' });
    expect((error as Error).message).toContain('Provided access token is invalid');
  });

  it('should map a 403 insufficient_scope to ShoperApiError', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(jsonResponse(403, { error: 'insufficient_scope' }));

    await expect(build(fetchImpl).get('/x')).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'insufficient_scope',
    });
  });

  it('should survive a non-JSON error body', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(new Response('<html>oops</html>', { status: 502 }));

    await expect(build(fetchImpl).get('/x')).rejects.toMatchObject({
      statusCode: 502,
      errorCode: undefined,
    });
  });

  it('should treat a redirect as an error instead of following it', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 302, headers: { location: 'https://evil.example' } })
      );

    await expect(build(fetchImpl).get('/x')).rejects.toMatchObject({ statusCode: 302 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('should wrap a transport failure in ShoperNetworkError', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));

    const error = await build(fetchImpl)
      .get('/x')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ShoperNetworkError);
    expect(error).toMatchObject({ timedOut: false });
    expect((error as ShoperNetworkError).originalError?.message).toBe('ECONNREFUSED');
  });

  it('should refuse a response that declares a body over the size cap', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(jsonResponse(200, {}, { 'content-length': String(5 * 1024 * 1024) }));

    await expect(build(fetchImpl).get('/x')).rejects.toBeInstanceOf(ShoperNetworkError);
  });

  it('should refuse a 2xx whose body is empty or not JSON', async () => {
    for (const body of ['', '<html>parked</html>']) {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(body, { status: 200 }));

      await expect(build(fetchImpl).get('/x')).rejects.toBeInstanceOf(ShoperNetworkError);
    }
  });

  it('should cap a chunked body that declares no content-length, and stop reading', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(97);
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl = jest.fn().mockResolvedValue(new Response(stream, { status: 200 }));

    await expect(build(fetchImpl).get('/x')).rejects.toBeInstanceOf(ShoperNetworkError);

    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(10);
  });

  it('should count bytes, not UTF-16 units, against the cap', async () => {
    // 3-byte characters: 1.5M of them is ~4.5 MB but only 1.5M UTF-16 units.
    const body = JSON.stringify({ t: '€'.repeat(1_500_000) });
    const fetchImpl = jest.fn().mockResolvedValue(new Response(body, { status: 200 }));

    await expect(build(fetchImpl).get('/x')).rejects.toBeInstanceOf(ShoperNetworkError);
  });

  it('should report a timeout when the request is aborted', async () => {
    jest.useFakeTimers();
    try {
      const fetchImpl = jest.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          })
      );
      const pending = build(fetchImpl as unknown as jest.Mock)
        .get('/x')
        .catch((e: unknown) => e);

      await jest.advanceTimersByTimeAsync(15_001);

      const error = await pending;
      expect(error).toBeInstanceOf(ShoperNetworkError);
      expect(error).toMatchObject({ timedOut: true });
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['a rate-limit queue timeout', new RateLimitTimeoutError(30_000)],
    ['an aborted rate-limit wait', new RateLimitAbortedError()],
  ])('should rethrow %s unwrapped, so the runner requeues it penalty-free', async (_l, error) => {
    const fetchImpl = jest.fn().mockRejectedValue(error);

    await expect(build(fetchImpl).get('/products')).rejects.toBe(error);
  });

  it.each([
    ['a rate-limit queue timeout', new RateLimitTimeoutError(30_000)],
    ['an aborted rate-limit wait', new RateLimitAbortedError()],
  ])('should mark %s as not sent, so a stock write is safe to send again', async (_l, error) => {
    const fetchImpl = jest.fn().mockRejectedValue(error);

    const thrown: unknown = await build(fetchImpl)
      .put('/product-stocks/181', { stock: 5 })
      .catch((e: unknown) => e);

    expect(thrown).toBe(error);
    expect(isRequestNotSentError(thrown)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('should not mark a request that timed out on the wire as not sent', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('ECONNRESET'));

    const thrown: unknown = await build(fetchImpl)
      .put('/product-stocks/181', { stock: 5 })
      .catch((e: unknown) => e);

    expect(isRequestNotSentError(thrown)).toBe(false);
  });

  it('should still wrap an ordinary transport failure as ShoperNetworkError', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('ECONNRESET'));

    await expect(build(fetchImpl).get('/products')).rejects.toBeInstanceOf(ShoperNetworkError);
  });
});
