import { classifyInvoiceFailure } from '@openlinker/core/invoicing';
import type { LoggerPort } from '@openlinker/shared/logging';
import { FakturowniaApiError } from '../../../domain/exceptions/fakturownia-api.error';
import { FakturowniaHttpClient, fakturowniaRejectedFields } from '../fakturownia-http-client';

const TOKEN = 'secret-token';

function setup(answer: Response | Error): {
  client: FakturowniaHttpClient;
  fetchMock: jest.Mock;
  logged: () => string;
} {
  const fetchMock = jest.fn(() =>
    answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
  );
  const logger = { log: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const client = new FakturowniaHttpClient(
    { subdomain: 'acme', apiToken: TOKEN },
    logger as unknown as LoggerPort,
    fetchMock as unknown as typeof fetch
  );
  return {
    client,
    fetchMock,
    logged: () => JSON.stringify(Object.values(logger).map((fn): unknown => fn.mock.calls)),
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

async function failure(promise: Promise<unknown>): Promise<FakturowniaApiError> {
  const error: unknown = await promise.then(
    () => new Error('expected a rejection'),
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(FakturowniaApiError);
  return error as FakturowniaApiError;
}

describe('FakturowniaHttpClient', () => {
  it('should send the token in the header only and never follow a redirect', async () => {
    const { client, fetchMock } = setup(json({ ok: true }));
    await client.get('/invoices.json', { oid: 'a b' });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://acme.fakturownia.pl/invoices.json?oid=a+b');
    expect(init.redirect).toBe('manual');
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
  });

  it('should name refused fields but neither log nor quote what was submitted', async () => {
    const body = { code: 'error', message: { buyer_tax_no: ['- 123 is wrong'] } };
    const { client, logged } = setup(json(body, 422));
    const error = await failure(client.post('/invoices.json', { secret: 'Jan Kowalski' }));

    expect(error.failureMode).toBe('rejected');
    expect(error.reasonIsOperatorSafe).toBe(true);
    expect(error.reason).toBe('Fakturownia refused these fields: buyer_tax_no (buyer tax id).');
    expect(logged()).not.toMatch(/123 is wrong|Kowalski|secret-token/);
    expect(error.message).not.toContain('123 is wrong');
  });

  it('should name at most five refused fields', async () => {
    const message = { a: [], b: [], c: [], d: [], e: [], f: [] };
    const { client } = setup(json({ message }, 422));
    const error = await failure(client.post('/invoices.json', {}));
    expect(error.reason).toBe('Fakturownia refused these fields: a, b, c, d, e.');
    expect(fakturowniaRejectedFields({ message })).toHaveLength(6);
  });

  it('should point a 401 at both the token and the subdomain', async () => {
    const { client } = setup(json({ code: 'error', message: 'login' }, 401));
    const error = await failure(client.get('/account.json'));
    expect(error.reason).toMatch(/token.*subdomain/i);
  });

  it.each([
    [500, 'in-doubt'],
    [429, 'rejected'],
    [302, 'rejected'],
  ])('should classify HTTP %s as %s', async (status, mode) => {
    const { client } = setup(new Response('{}', { status }));
    expect((await failure(client.post('/invoices.json', {}))).failureMode).toBe(mode);
  });

  it('should treat an unreadable success as in doubt', async () => {
    const { client } = setup(new Response('<html>', { status: 200 }));
    expect(classifyInvoiceFailure(await failure(client.post('/invoices.json', {})))).toMatchObject({
      failureMode: 'in-doubt',
      failureCode: 'provider-answer-inconclusive',
    });
  });

  it('should treat a lost connection as in doubt and an unsent request as rejected', async () => {
    const lost = setup(new TypeError('fetch failed'));
    expect((await failure(lost.client.post('/x', {}))).failureMode).toBe('in-doubt');

    const unsent = setup(
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    );
    expect((await failure(unsent.client.post('/x', {}))).failureMode).toBe('rejected');
  });

  it('should abort a request that never answers', async () => {
    jest.useFakeTimers();
    try {
      const { client, fetchMock } = setup(json({}));
      fetchMock.mockImplementation(((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })) as never);
      const pending = failure(client.post('/invoices.json', {}));
      await jest.advanceTimersByTimeAsync(30_000);
      const error = await pending;
      expect(error.failureMode).toBe('in-doubt');
      expect(error.message).toContain('timed out');
    } finally {
      jest.useRealTimers();
    }
  });

  it('should return null for a file that is only a redirect, and bytes otherwise', async () => {
    expect(await setup(new Response('x', { status: 302 })).client.getBinary('/f')).toBeNull();

    const file = await setup(
      new Response('PDF', { status: 200, headers: { 'content-type': 'application/pdf' } })
    ).client.getBinary('/f');
    expect(Buffer.from(file?.data ?? []).toString()).toBe('PDF');
    expect(file?.contentType).toBe('application/pdf');
  });

  it('should read no field names from a plain-text message', () => {
    expect(fakturowniaRejectedFields({ message: 'nope' })).toEqual([]);
    expect(fakturowniaRejectedFields(null)).toEqual([]);
  });
});
