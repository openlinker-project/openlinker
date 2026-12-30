import { classifyInvoiceFailure } from '@openlinker/core/invoicing';
import type { LoggerPort } from '@openlinker/shared/logging';
import { WfirmaApiError } from '../../../domain/exceptions/wfirma-api.error';
import { WfirmaHttpClient } from '../wfirma-http-client';

const KEYS = { accessKey: 'acc-secret', secretKey: 'sec-secret', appKey: 'app-secret' };

function setup(answer: Response | Error): {
  client: WfirmaHttpClient;
  fetchMock: jest.Mock;
  logged: () => string;
} {
  const fetchMock = jest.fn(() =>
    answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
  );
  const logger = { log: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const client = new WfirmaHttpClient(
    KEYS,
    '55',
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

async function failure(promise: Promise<unknown>): Promise<WfirmaApiError> {
  const error: unknown = await promise.then(
    () => new Error('expected a rejection'),
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(WfirmaApiError);
  return error as WfirmaApiError;
}

describe('WfirmaHttpClient', () => {
  it('should name the company in every call and send the keys in headers only', async () => {
    const { client, fetchMock } = setup(json({ status: { code: 'OK' }, invoices: {} }));
    await client.call('invoices/find', { invoices: {} });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://api2.wfirma.pl/invoices/find?inputFormat=json&outputFormat=json&company_id=55'
    );
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: KEYS });
    expect(init.body).toBe('{"api":{"invoices":{}}}');
  });

  it('should read the outcome from the body, not from HTTP 200', async () => {
    const { client } = setup(
      json({
        status: { code: 'ERROR' },
        invoices: {
          0: {
            invoice: {
              errors: { 0: { error: { field: 'date', message: 'Data ACME' } } },
              contractor: { errors: { 0: { error: { field: 'nip', message: 'Zły NIP 123' } } } },
            },
          },
        },
      })
    );
    const error = await failure(client.call('invoices/add', {}));
    expect(error.failureMode).toBe('rejected');
    expect(error.reason).toBe('wFirma refused these fields: date, nip (buyer tax id).');
    // wFirma's own texts can echo buyer data.
    expect(`${error.message} ${error.reason}`).not.toMatch(/ACME|123/);
  });

  it('should explain a missing KSeF authorisation', async () => {
    const { client } = setup(
      json({
        status: { code: 'ERROR' },
        invoices: { 0: { invoice: { errors: [{ error: { field: 'id', message: 'Brak autoryzacji w KSeF 2.0.' } }] } } },
      })
    );
    const error = await failure(client.call('invoices/add', {}));
    expect(error).toMatchObject({ failureMode: 'rejected', failureCause: 'connection-setup' });
    expect(error.reason).toContain('not authorised in KSeF');
  });

  it.each([
    ['AUTH', 401, /keys/],
    ['ACCESS DENIED', 200, /permission/],
    ['COMPANY ID REQUIRED', 200, /company ID/],
  ])('should give %s its own message', async (code, http, reason) => {
    const { client } = setup(json({ status: { code } }, http));
    const error = await failure(client.call('invoices/find'));
    expect(error).toMatchObject({ code, failureMode: 'rejected' });
    expect(error.reason).toMatch(reason);
  });

  it.each([
    ['FATAL', json({ status: { code: 'FATAL' } })],
    ['an unknown code', json({ status: { code: 'SOMETHING NEW' } })],
    ['no JSON', new Response('<html>', { status: 200 })],
    ['a 502', new Response('Bad gateway', { status: 502 })],
    ['a dropped connection', new Error('socket hang up')],
  ])('should leave a write in doubt after %s', async (_name, answer) => {
    const { client } = setup(answer);
    const error = await failure(client.call('invoices/add', {}));
    expect(classifyInvoiceFailure(error).failureMode).toBe('in-doubt');
  });

  it('should return a PDF and refuse anything else in its place', async () => {
    const pdf = await setup(new Response('%PDF-1.7 x')).client.download('invoices/download/1');
    expect(Buffer.from(pdf).toString()).toBe('%PDF-1.7 x');
    const { client } = setup(json({ status: { code: 'NOT FOUND' } }));
    expect((await failure(client.download('invoices/download/1'))).code).toBe('NOT FOUND');
    await failure(setup(new Response('<html>')).client.download('invoices/download/1'));
  });

  it('should never log or throw the keys', async () => {
    for (const answer of [json({ status: { code: 'AUTH' } }, 401), new Error('boom')]) {
      const { client, logged } = setup(answer);
      const error = await failure(client.call('invoices/find'));
      expect(`${logged()} ${error.message} ${error.reason} ${JSON.stringify(error)}`).not.toMatch(
        /-secret/
      );
    }
  });
});
