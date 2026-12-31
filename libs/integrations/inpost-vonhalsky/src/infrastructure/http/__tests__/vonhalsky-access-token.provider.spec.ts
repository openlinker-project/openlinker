/**
 * InPost Von Halsky Access Token Provider - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http/__tests__
 */
import {
  answer,
  caught,
  CLIENT_ID,
  CLIENT_SECRET,
  login,
  scriptedFetch,
  STAGE_ERRORS,
  TOKEN_URL,
  type FetchMock,
} from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyApiException } from '../../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../../../domain/exceptions/vonhalsky-authentication.exception';
import { VonHalskyMissingScopeException } from '../../../domain/exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyNetworkException } from '../../../domain/exceptions/vonhalsky-network.exception';
import { VonHalskyUnreadableAnswerException } from '../../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  createVonHalskyTokenStore,
  VonHalskyAccessTokenProvider,
  type VonHalskyTokenStore,
} from '../vonhalsky-access-token.provider';

function provider(
  fetchMock: FetchMock,
  store: VonHalskyTokenStore = createVonHalskyTokenStore(),
  clientSecret: string = CLIENT_SECRET,
  environment: 'stage' | 'production' = 'stage',
): VonHalskyAccessTokenProvider {
  return new VonHalskyAccessTokenProvider(
    environment,
    { clientId: CLIENT_ID, clientSecret },
    fetchMock as unknown as typeof fetch,
    store,
  );
}

describe('VonHalskyAccessTokenProvider', () => {
  afterEach(() => jest.useRealTimers());

  it('should log in with Basic auth and all five scopes', async () => {
    const fetchMock = scriptedFetch(login());
    await provider(fetchMock).get();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(TOKEN_URL);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
    );
    const form = new URLSearchParams(init.body as string);
    expect(form.get('grant_type')).toBe('client_credentials');
    expect(form.get('scope')).toBe(
      'api:categories:read api:offers:read api:offers:write api:orders:read api:orders:write',
    );
  });

  it('should use the production host for a production connection', async () => {
    const fetchMock = scriptedFetch(login());
    await provider(fetchMock, undefined, undefined, 'production').get();
    expect(fetchMock.mock.calls[0][0]).toBe('https://account.inpost-group.com/oauth2/token');
  });

  it('should reuse a token until a minute before it expires', async () => {
    jest.useFakeTimers();
    const store = createVonHalskyTokenStore();
    const fetchMock = scriptedFetch(login('first', 599), login('second', 599));

    expect(await provider(fetchMock, store).get()).toBe('first');
    jest.advanceTimersByTime(538_000);
    expect(await provider(fetchMock, store).get()).toBe('first');
    jest.advanceTimersByTime(1_000);
    expect(await provider(fetchMock, store).get()).toBe('second');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should assume five minutes when InPost names no lifetime', async () => {
    jest.useFakeTimers();
    const fetchMock = scriptedFetch(answer(200, { access_token: 'first' }), login('second'));
    const tokens = provider(fetchMock);

    await tokens.get();
    jest.advanceTimersByTime(239_000);
    expect(await tokens.get()).toBe('first');
    jest.advanceTimersByTime(1_000);
    expect(await tokens.get()).toBe('second');
  });

  it('should use a very short token once and not keep it', async () => {
    const fetchMock = scriptedFetch(login('first', 30), login('second', 30));
    const tokens = provider(fetchMock);
    expect(await tokens.get()).toBe('first');
    expect(await tokens.get()).toBe('second');
  });

  it('should log in once for parallel callers', async () => {
    const store = createVonHalskyTokenStore();
    const fetchMock = scriptedFetch(login());
    await Promise.all([provider(fetchMock, store).get(), provider(fetchMock, store).get()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('should log in again after a failed login', async () => {
    const tokens = provider(scriptedFetch(answer(500), login()));
    await expect(tokens.get()).rejects.toBeInstanceOf(VonHalskyApiException);
    await expect(tokens.get()).resolves.toBeDefined();
  });

  it('should not find the old token when the secret or the environment changes', async () => {
    const store = createVonHalskyTokenStore();
    const fetchMock = scriptedFetch(login('a'), login('b'), login('c'));
    expect(await provider(fetchMock, store).get()).toBe('a');
    expect(await provider(fetchMock, store, 'rotated').get()).toBe('b');
    expect(await provider(fetchMock, store, CLIENT_SECRET, 'production').get()).toBe('c');
  });

  it('should keep a newer token when a late caller reports the old one', async () => {
    const tokens = provider(scriptedFetch(login('new')));
    await tokens.get();
    tokens.invalidate('old');
    expect(await tokens.get()).toBe('new');
  });

  it.each([
    ['401 invalid_client', STAGE_ERRORS.rejectedKeys(), VonHalskyAuthenticationException],
    ['400 invalid_client', answer(400, { error: 'invalid_client' }), VonHalskyAuthenticationException],
    ['401 without a body', answer(401), VonHalskyAuthenticationException],
    ['invalid_scope', answer(400, { error: 'invalid_scope' }), VonHalskyMissingScopeException],
    ['another refusal', answer(400, { error: 'invalid_request' }), VonHalskyApiException],
    ['a throttle', answer(429, undefined, { 'Retry-After': '7' }), VonHalskyApiException],
    ['no token in the answer', answer(200, {}), VonHalskyUnreadableAnswerException],
    ['an answer that is not JSON', answer(200, '<html>'), VonHalskyUnreadableAnswerException],
    ['no answer', new TypeError('fetch failed'), VonHalskyNetworkException],
  ])('should classify %s', async (_name, scripted, expected) => {
    expect(await caught(provider(scriptedFetch(scripted)).get())).toBeInstanceOf(expected);
  });

  it('should blame the login method, not the keys, when the application may not use it', async () => {
    const refused = answer(400, { error: 'unauthorized_client' });
    const error = await caught(provider(scriptedFetch(refused)).get());
    expect(error).toBeInstanceOf(VonHalskyAuthenticationException);
    expect((error as Error).message).toContain('login method Client credentials');
    expect((error as Error).message).not.toContain('secret');
  });
});
