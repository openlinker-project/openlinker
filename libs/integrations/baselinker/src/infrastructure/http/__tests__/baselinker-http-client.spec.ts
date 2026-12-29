import { RateLimitTimeoutError } from '@openlinker/shared/rate-limit';

import { TOKEN, fakeBase } from '../../../__tests__/baselinker-test-data';
import { BaselinkerApiError } from '../../../domain/exceptions/baselinker-api.error';
import { BaselinkerNetworkError } from '../../../domain/exceptions/baselinker-network.error';
import { BaselinkerHttpClient } from '../baselinker-http-client';

function clientAnswering(body: string, status = 200): BaselinkerHttpClient {
  return new BaselinkerHttpClient(TOKEN, jest.fn().mockResolvedValue(new Response(body, { status })));
}

async function failureOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe('BaselinkerHttpClient', () => {
  it('should post the method and its JSON parameters with the token in the header', async () => {
    const base = fakeBase({ getInventoryCategories: { categories: [] } });

    await new BaselinkerHttpClient(TOKEN, base.fetch).call('getInventoryCategories', { inventory_id: 7 });

    const [url, init] = base.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.baselinker.com/connector.php');
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(init.headers).toMatchObject({ 'X-BLToken': TOKEN });
    expect(init.body).not.toContain(TOKEN);
    expect(base.paramsOf('getInventoryCategories')).toEqual([{ inventory_id: 7 }]);
  });

  it('should raise the refusal Base puts in a 200 body, without the token', async () => {
    const error = await failureOf(
      clientAnswering(
        '{"status":"ERROR","error_code":"ERROR_BAD_TOKEN","error_message":"Invalid user token"}',
      ).call('getInventories', {}),
    );

    expect(error).toBeInstanceOf(BaselinkerApiError);
    expect((error as BaselinkerApiError).isTokenRejected()).toBe(true);
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it('should raise a non-2xx answer that carries no Base body', async () => {
    const error = await failureOf(clientAnswering('<html>', 503).call('getInventories', {}));

    expect(error).toBeInstanceOf(BaselinkerApiError);
    expect((error as BaselinkerApiError).isUnavailable()).toBe(true);
  });

  it.each(['', '<html>', '[]', '{"inventories":[]}'])(
    'should not take a 200 body %p for an answer',
    async (body) => {
      expect(await failureOf(clientAnswering(body).call('getInventories', {}))).toBeInstanceOf(
        BaselinkerNetworkError,
      );
    },
  );

  it('should rethrow a rate-limiter rejection unwrapped', async () => {
    const rejection = new RateLimitTimeoutError(1000);
    const client = new BaselinkerHttpClient(TOKEN, jest.fn().mockRejectedValue(rejection));

    expect(await failureOf(client.call('getInventories', {}))).toBe(rejection);
  });

  it('should report a transport failure as a network error', async () => {
    const client = new BaselinkerHttpClient(TOKEN, jest.fn().mockRejectedValue(new Error('ENOTFOUND')));

    expect(await failureOf(client.call('getInventories', {}))).toBeInstanceOf(BaselinkerNetworkError);
  });
});
