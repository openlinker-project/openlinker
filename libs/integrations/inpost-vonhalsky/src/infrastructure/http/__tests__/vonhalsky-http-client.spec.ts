/**
 * InPost Von Halsky HTTP Client - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http/__tests__
 */
import { isRequestNotSentError } from '@openlinker/shared/http';
import { RateLimitAbortedError } from '@openlinker/shared/rate-limit';

import {
  answer,
  API_URL,
  caught,
  ORGANIZATION_ID,
  scriptedFetch,
  STAGE_ERRORS,
  type FetchMock,
} from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyAmbiguousWriteException } from '../../../domain/exceptions/vonhalsky-ambiguous-write.exception';
import { VonHalskyApiException } from '../../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../../../domain/exceptions/vonhalsky-authentication.exception';
import { VonHalskyMissingScopeException } from '../../../domain/exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyNetworkException } from '../../../domain/exceptions/vonhalsky-network.exception';
import { VonHalskyOrganizationAccessException } from '../../../domain/exceptions/vonhalsky-organization-access.exception';
import { VonHalskyUnreadableAnswerException } from '../../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { VonHalskyHttpClient, VONHALSKY_REQUEST_TIMEOUT_MS } from '../vonhalsky-http-client';
import { vonHalskyOrganizationPath } from '../vonhalsky-http-client.interface';

const ORDERS = vonHalskyOrganizationPath(ORGANIZATION_ID, '/orders');
const OFFERS = vonHalskyOrganizationPath(ORGANIZATION_ID, '/offers');

interface TokensMock {
  get: jest.Mock<Promise<string>, []>;
  invalidate: jest.Mock<void, [string]>;
}

function setup(...script: Array<Response | Error>): {
  client: VonHalskyHttpClient;
  fetchMock: FetchMock;
  tokens: TokensMock;
} {
  const fetchMock = scriptedFetch(...script);
  const tokens: TokensMock = {
    get: jest.fn().mockResolvedValueOnce('token-1').mockResolvedValue('token-2'),
    invalidate: jest.fn(),
  };
  const client = new VonHalskyHttpClient(
    {
      connectionId: 'connection-1',
      apiBaseUrl: API_URL,
      organizationId: ORGANIZATION_ID,
      readRetryDelaysMs: [0, 0],
    },
    tokens,
    fetchMock as unknown as typeof fetch,
  );
  return { client, fetchMock, tokens };
}

const headersOf = (fetchMock: FetchMock, call = 0): Record<string, string> =>
  fetchMock.mock.calls[call][1].headers as Record<string, string>;

describe('VonHalskyHttpClient', () => {
  describe('requests', () => {
    it('should keep the /inpsa prefix, send the query and ask for Polish texts', async () => {
      const { client, fetchMock } = setup(answer(200, { data: [] }));
      await expect(client.get(ORDERS, { limit: 1, sort: undefined })).resolves.toEqual({ data: [] });

      expect(fetchMock.mock.calls[0][0]).toBe(
        `https://stage-api.inpost-group.com/inpsa/v1/organizations/${ORGANIZATION_ID}/orders?limit=1`,
      );
      expect(headersOf(fetchMock)).toEqual({
        Authorization: 'Bearer token-1',
        Accept: 'application/json',
        'Accept-Language': 'pl',
      });
      expect(fetchMock.mock.calls[0][1].redirect).toBe('manual');
    });

    it('should build a v2 path', () => {
      expect(vonHalskyOrganizationPath('a/b', '/refunds', 'v2')).toBe('/v2/organizations/a%2Fb/refunds');
    });

    it.each([
      [{}, 'application/json'],
      [{ mergePatch: true }, 'application/merge-patch+json'],
    ])('should send a patch with %p as %s', async (options, contentType) => {
      const { client, fetchMock } = setup(answer(200, {}));
      await client.patch(`${OFFERS}/1`, { stock: 3 }, options);
      expect(headersOf(fetchMock)['Content-Type']).toBe(contentType);
      expect(fetchMock.mock.calls[0][1].body).toBe('{"stock":3}');
    });

    it('should return undefined when a success has no body', async () => {
      const { client } = setup(answer(202));
      await expect(client.post(`${OFFERS}/1/close`, {})).resolves.toBeUndefined();
    });
  });

  describe('401', () => {
    it('should log in again and repeat even a write, because nothing was processed', async () => {
      const { client, fetchMock, tokens } = setup(STAGE_ERRORS.badToken(), answer(201, { id: 1 }));
      await expect(client.post(OFFERS, {})).resolves.toEqual({ id: 1 });
      expect(tokens.invalidate).toHaveBeenCalledWith('token-1');
      expect(headersOf(fetchMock, 1).Authorization).toBe('Bearer token-2');
    });

    it('should report rejected keys when a fresh token is refused too', async () => {
      const { client, fetchMock } = setup(STAGE_ERRORS.badToken(), STAGE_ERRORS.badToken());
      expect(await caught(client.get(ORDERS))).toBeInstanceOf(VonHalskyAuthenticationException);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('403', () => {
    it('should read an empty body on an organization path as a wrong organization', async () => {
      const { client } = setup(STAGE_ERRORS.wrongOrganization());
      const error = await caught(client.get(ORDERS));
      expect(error).toBeInstanceOf(VonHalskyOrganizationAccessException);
      expect((error as Error).message).toContain('Integrations -> API');
    });

    it('should not blame the organization when the path has none', async () => {
      const { client } = setup(answer(403));
      expect(await caught(client.get('/v1/categories'))).toBeInstanceOf(VonHalskyApiException);
    });

    it('should name the missing scope', async () => {
      const { client } = setup(STAGE_ERRORS.missingScope());
      const error = (await caught(client.patch(`${OFFERS}/stocks`, {}))) as VonHalskyMissingScopeException;
      expect(error).toBeInstanceOf(VonHalskyMissingScopeException);
      expect(error.scope).toBe('api:offers:write');
      expect(error.message).toMatch(/^Missing permission: api:offers:write \(api:offers:write\)/);
    });

    it('should not guess when the body says something else', async () => {
      const { client } = setup(answer(403, '<html>blocked</html>'));
      expect(await caught(client.get(ORDERS))).toBeInstanceOf(VonHalskyApiException);
    });
  });

  describe('refusals', () => {
    it('should show the text InPost hides in details, and keep it on the error', async () => {
      const { client } = setup(STAGE_ERRORS.wrongData());
      const error = (await caught(client.get(ORDERS, { limit: 99 }))) as VonHalskyApiException;
      expect(error.statusCode).toBe(400);
      expect(error.errorCode).toBe('CONSTRAINT_VIOLATION');
      expect(error.details).toHaveLength(1);
      expect(error.message).toContain('limit: musi być mniejsze lub równe 30');
      expect(error.message).not.toContain('99');
    });

    it.each([
      ['seconds', '120', 120],
      ['a broken value', 'soon', null],
      ['a past date', 'Wed, 21 Oct 2020 07:28:00 GMT', 0],
    ])('should read Retry-After as %s', async (_name, header, expected) => {
      const { client, fetchMock } = setup(answer(429, undefined, { 'Retry-After': header }));
      const error = (await caught(client.get(ORDERS))) as VonHalskyApiException;
      expect(error.retryAfterSeconds).toBe(expected);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should read Retry-After as a date', async () => {
      const at = new Date(Date.now() + 90_000).toUTCString();
      const { client } = setup(answer(429, undefined, { 'Retry-After': at }));
      const error = (await caught(client.get(ORDERS))) as VonHalskyApiException;
      expect(error.retryAfterSeconds).toBeGreaterThan(85);
      expect(error.retryAfterSeconds).toBeLessThanOrEqual(90);
    });
  });

  describe('repeats', () => {
    it.each([500, 502, 504])('should repeat a read after HTTP %d', async (status) => {
      const { client, fetchMock } = setup(answer(status), new TypeError('fetch failed'), answer(200, 1));
      await expect(client.get(ORDERS)).resolves.toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('should send a read once when the caller asks for no retry', async () => {
      const { client, fetchMock } = setup(answer(502));
      expect(await caught(client.get(ORDERS, undefined, { retry: false }))).toMatchObject({ statusCode: 502 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should give up on a read after three tries', async () => {
      const { client, fetchMock } = setup(answer(500), answer(500), answer(500));
      expect(await caught(client.get(ORDERS))).toMatchObject({ statusCode: 500 });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it.each([400, 404, 429, 503])('should not repeat a read after HTTP %d', async (status) => {
      const { client, fetchMock } = setup(answer(status));
      expect(await caught(client.get(ORDERS))).toMatchObject({ statusCode: status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a server error', answer(503), 503],
      ['a lost answer', new Error('socket hang up'), null],
      ['an unreadable success', answer(201, '<html>'), 201],
    ])('should call a write ambiguous after %s, and never repeat it', async (_n, scripted, status) => {
      const { client, fetchMock } = setup(scripted);
      const error = await caught(client.post(OFFERS, {}));
      expect(error).toBeInstanceOf(VonHalskyAmbiguousWriteException);
      expect(error).toMatchObject({ statusCode: status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should not repeat a repeatable write either, but keep it safe for a job to repeat', async () => {
      const { client, fetchMock } = setup(answer(500));
      const error = await caught(client.patch(`${OFFERS}/stocks`, {}, { idempotent: true }));
      expect(error).toBeInstanceOf(VonHalskyApiException);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should not call a write ambiguous when it provably never left', async () => {
      const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      const { client } = setup(refused);
      const error = await caught(client.post(OFFERS, {}));
      expect(error).toBeInstanceOf(VonHalskyNetworkException);
      expect(error).not.toBeInstanceOf(VonHalskyAmbiguousWriteException);
      expect(isRequestNotSentError(error)).toBe(true);
    });

    it('should not call a write ambiguous when the login before it failed', async () => {
      const { client, fetchMock, tokens } = setup();
      const lost = new VonHalskyNetworkException('InPost Von Halsky login did not answer');
      tokens.get.mockReset().mockRejectedValue(lost);
      expect(await caught(client.post(OFFERS, {}))).toBe(lost);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should call a write ambiguous when its second try after a new login is lost', async () => {
      const { client, fetchMock } = setup(STAGE_ERRORS.badToken(), new Error('socket hang up'));
      expect(await caught(client.post(OFFERS, {}))).toBeInstanceOf(VonHalskyAmbiguousWriteException);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('should pass a rate-limit wait error through unchanged', async () => {
      const waiting = new RateLimitAbortedError();
      const { client, fetchMock } = setup(waiting);
      expect(await caught(client.post(OFFERS, {}))).toBe(waiting);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should refuse a read that is not JSON', async () => {
      const { client } = setup(answer(200, '<html>'));
      expect(await caught(client.get(ORDERS))).toBeInstanceOf(VonHalskyUnreadableAnswerException);
    });
  });

  it('should end a request that takes too long', async () => {
    jest.useFakeTimers();
    try {
      const hanging = jest.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const client = new VonHalskyHttpClient(
        {
          connectionId: 'connection-1',
          apiBaseUrl: API_URL,
          organizationId: ORGANIZATION_ID,
          readRetryDelaysMs: [],
        },
        { get: jest.fn().mockResolvedValue('token'), invalidate: jest.fn() },
        hanging as unknown as typeof fetch,
      );
      const failure = caught(client.get(ORDERS));
      await jest.advanceTimersByTimeAsync(VONHALSKY_REQUEST_TIMEOUT_MS);
      expect(await failure).toMatchObject({ name: 'VonHalskyNetworkException', timedOut: true });
    } finally {
      jest.useRealTimers();
    }
  });
});
