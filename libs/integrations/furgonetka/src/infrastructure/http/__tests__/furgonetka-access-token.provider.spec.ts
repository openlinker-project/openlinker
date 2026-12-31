/**
 * FurgonetkaAccessTokenProvider - unit tests
 *
 * The refresh token is single-use and rotating, so the provider must refresh
 * at most once across processes, adopt a peer's refresh instead of spending
 * the token again, and write the new pair back at once.
 */
import { ContendedWriteError, type SyncLockPort } from '@openlinker/core/sync';

import { FurgonetkaApiException } from '../../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaConfigException } from '../../../domain/exceptions/furgonetka-config.exception';
import { FurgonetkaNetworkException } from '../../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaUnauthorizedException } from '../../../domain/exceptions/furgonetka-unauthorized.exception';
import type { FurgonetkaCredentialsWriterPort } from '../../../domain/ports/furgonetka-credentials-writer.port';
import type { FurgonetkaCredentials } from '../../../domain/types/furgonetka-credentials.types';
import {
  FurgonetkaAccessTokenProvider,
  furgonetkaRefreshLockKey,
  type FurgonetkaTokenRefreshDeps,
} from '../furgonetka-access-token.provider';

const BASE = 'https://api.sandbox.furgonetka.pl';
const DAY_MS = 24 * 60 * 60_000;

function credentials(overrides: Partial<FurgonetkaCredentials> = {}): FurgonetkaCredentials {
  return {
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    expiresAt: new Date(Date.now() + 10 * DAY_MS).toISOString(),
    clientId: 'client',
    clientSecret: 'secret',
    ...overrides,
  };
}

function expiringSoon(overrides: Partial<FurgonetkaCredentials> = {}): FurgonetkaCredentials {
  return credentials({ expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(), ...overrides });
}

function tokenReply(body: Record<string, unknown>, status = 200): jest.Mock {
  return jest.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function lock(acquired = true): jest.Mocked<SyncLockPort> {
  return {
    acquire: jest.fn().mockResolvedValue(acquired ? 'lock-token' : null),
    release: jest.fn().mockResolvedValue(true),
    extend: jest.fn().mockResolvedValue(true),
  } as unknown as jest.Mocked<SyncLockPort>;
}

function writer(): jest.Mocked<FurgonetkaCredentialsWriterPort> {
  return { replace: jest.fn().mockResolvedValue(undefined) };
}

function deps(overrides: Partial<FurgonetkaTokenRefreshDeps> = {}): FurgonetkaTokenRefreshDeps {
  return {
    credentialsRef: 'db:cred-1',
    reload: jest.fn(),
    writer: writer(),
    lock: lock(),
    sleep: () => Promise.resolve(),
    ...overrides,
  };
}

describe('FurgonetkaAccessTokenProvider', () => {
  it('should hand back the stored token while it has more than a day left', async () => {
    const tokenFetch = jest.fn();
    const provider = new FurgonetkaAccessTokenProvider(BASE, 'c1', credentials(), deps({ tokenFetch }));

    await expect(provider.get()).resolves.toBe('old-access');
    expect(tokenFetch).not.toHaveBeenCalled();
  });

  it('should refresh under the lock and write the rotated pair back when less than a day is left', async () => {
    const tokenFetch = tokenReply({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 2592000 });
    const d = deps({ tokenFetch, reload: jest.fn().mockResolvedValue(expiringSoon()) });
    const provider = new FurgonetkaAccessTokenProvider(BASE, 'c1', expiringSoon(), d);

    await expect(provider.get()).resolves.toBe('new-access');

    const [url, init] = tokenFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/oauth/token`);
    const form = new URLSearchParams(String(init.body));
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('old-refresh');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('client:secret').toString('base64')}`,
    );
    expect(d.lock?.acquire).toHaveBeenCalledWith(furgonetkaRefreshLockKey('c1'), expect.any(Number));
    expect(d.writer?.replace).toHaveBeenCalledWith(
      'db:cred-1',
      expect.objectContaining({ accessToken: 'new-access', refreshToken: 'new-refresh', clientId: 'client' }),
    );
    expect(d.lock?.release).toHaveBeenCalledWith(furgonetkaRefreshLockKey('c1'), 'lock-token');
  });

  it('should adopt a token a peer stored instead of refreshing again', async () => {
    const tokenFetch = jest.fn();
    const peer = credentials({ accessToken: 'peer-access', refreshToken: 'peer-refresh' });
    const d = deps({ tokenFetch, reload: jest.fn().mockResolvedValue(peer) });
    const provider = new FurgonetkaAccessTokenProvider(BASE, 'c1', expiringSoon(), d);

    await expect(provider.get()).resolves.toBe('peer-access');
    expect(tokenFetch).not.toHaveBeenCalled();
    expect(d.writer?.replace).not.toHaveBeenCalled();
  });

  it('should wait for the peer holding the lock and adopt its token, never spending the refresh token', async () => {
    const tokenFetch = jest.fn();
    const reload = jest
      .fn()
      .mockResolvedValueOnce(expiringSoon())
      .mockResolvedValueOnce(credentials({ accessToken: 'peer-access' }));
    const provider = new FurgonetkaAccessTokenProvider(
      BASE,
      'c1',
      expiringSoon(),
      deps({ tokenFetch, reload, lock: lock(false) }),
    );

    await expect(provider.get()).resolves.toBe('peer-access');
    expect(tokenFetch).not.toHaveBeenCalled();
  });

  it('should report a contended write when the peer never stores a new token', async () => {
    const tokenFetch = jest.fn();
    const provider = new FurgonetkaAccessTokenProvider(
      BASE,
      'c1',
      expiringSoon(),
      deps({ tokenFetch, reload: jest.fn().mockResolvedValue(expiringSoon()), lock: lock(false) }),
    );

    await expect(provider.get()).rejects.toBeInstanceOf(ContendedWriteError);
    expect(tokenFetch).not.toHaveBeenCalled();
  });

  it('should refresh once after a rejection when the stored token is the rejected one', async () => {
    const tokenFetch = tokenReply({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 2592000 });
    const provider = new FurgonetkaAccessTokenProvider(
      BASE,
      'c1',
      credentials(),
      deps({ tokenFetch, reload: jest.fn().mockResolvedValue(credentials()) }),
    );

    await expect(provider.renewAfterRejection('old-access')).resolves.toBe('new-access');
    expect(tokenFetch).toHaveBeenCalledTimes(1);
  });

  it('should not refresh after a rejection when the stored token already moved on', async () => {
    const tokenFetch = jest.fn();
    const provider = new FurgonetkaAccessTokenProvider(
      BASE,
      'c1',
      credentials(),
      deps({ tokenFetch, reload: jest.fn().mockResolvedValue(credentials({ accessToken: 'peer-access' })) }),
    );

    await expect(provider.renewAfterRejection('old-access')).resolves.toBe('peer-access');
    expect(tokenFetch).not.toHaveBeenCalled();
  });

  it('should turn invalid_grant into an unauthorized exception and release the lock', async () => {
    const tokenFetch = tokenReply(
      { error: 'invalid_grant', error_description: 'The refresh token is invalid.', hint: 'Token has been revoked' },
      400,
    );
    const d = deps({ tokenFetch, reload: jest.fn().mockResolvedValue(credentials()) });
    const provider = new FurgonetkaAccessTokenProvider(BASE, 'c1', credentials(), d);

    await expect(provider.renewAfterRejection('old-access')).rejects.toBeInstanceOf(FurgonetkaUnauthorizedException);
    expect(d.writer?.replace).not.toHaveBeenCalled();
    expect(d.lock?.release).toHaveBeenCalled();
  });

  it.each([429, 503])('should not read a %i with an invalid_grant body as refused credentials', async (status) => {
    const d = deps({
      tokenFetch: tokenReply({ error: 'invalid_grant' }, status),
      reload: jest.fn().mockResolvedValue(credentials()),
    });
    const provider = new FurgonetkaAccessTokenProvider(BASE, 'c1', credentials(), d);

    const error: unknown = await provider.renewAfterRejection('old-access').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(FurgonetkaApiException);
    expect(error).toMatchObject({ statusCode: status });
  });

  it('should refuse to refresh without a lock or without a writer', async () => {
    const noLock = new FurgonetkaAccessTokenProvider(BASE, 'c1', credentials(), deps({ lock: undefined }));
    const noWriter = new FurgonetkaAccessTokenProvider(BASE, 'c1', credentials(), deps({ writer: undefined }));

    await expect(noLock.renewAfterRejection('old-access')).rejects.toBeInstanceOf(FurgonetkaConfigException);
    await expect(noWriter.renewAfterRejection('old-access')).rejects.toBeInstanceOf(FurgonetkaConfigException);
  });

  it('should keep using a still-valid token when the early refresh cannot reach Furgonetka', async () => {
    const tokenFetch = jest.fn().mockRejectedValue(new Error('ECONNRESET'));
    const provider = new FurgonetkaAccessTokenProvider(
      BASE,
      'c1',
      expiringSoon(),
      deps({ tokenFetch, reload: jest.fn().mockResolvedValue(expiringSoon()) }),
    );

    await expect(provider.get()).resolves.toBe('old-access');
  });

  it('should fail when the token has expired and the refresh cannot reach Furgonetka', async () => {
    const expired = credentials({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    const provider = new FurgonetkaAccessTokenProvider(
      BASE,
      'c1',
      expired,
      deps({ tokenFetch: jest.fn().mockRejectedValue(new Error('ECONNRESET')), reload: jest.fn().mockResolvedValue(expired) }),
    );

    await expect(provider.get()).rejects.toBeInstanceOf(FurgonetkaNetworkException);
  });

  it('should retry the write-back and still hand out the new token when storing keeps failing', async () => {
    const w = { replace: jest.fn().mockRejectedValue(new Error('db down')) };
    const provider = new FurgonetkaAccessTokenProvider(
      BASE,
      'c1',
      expiringSoon(),
      deps({
        writer: w,
        tokenFetch: tokenReply({ access_token: 'new-access', refresh_token: 'new-refresh' }),
        reload: jest.fn().mockResolvedValue(expiringSoon()),
      }),
    );

    await expect(provider.get()).resolves.toBe('new-access');
    expect(w.replace).toHaveBeenCalledTimes(3);
  });
});
