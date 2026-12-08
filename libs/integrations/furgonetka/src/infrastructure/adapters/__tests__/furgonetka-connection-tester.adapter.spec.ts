/**
 * FurgonetkaConnectionTesterAdapter - unit tests
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { SyncLockPort } from '@openlinker/core/sync';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { FurgonetkaConnectionTesterAdapter } from '../furgonetka-connection-tester.adapter';

function connection(config: Record<string, unknown> = { environment: 'sandbox' }): Connection {
  return new Connection(
    'conn-1',
    'furgonetka',
    'Furgonetka',
    'active',
    config,
    'db:cred-1',
    new Date(),
    new Date(),
    'furgonetka.api.v1',
    [],
  );
}

const resolver = {
  get: jest.fn().mockResolvedValue({
    accessToken: 'jwt',
    refreshToken: 'def50',
    expiresAt: new Date(Date.now() + 10 * 24 * 60 * 60_000).toISOString(),
    clientId: 'client',
    clientSecret: 'secret',
  }),
} as unknown as CredentialsResolverPort;

function transport(fetchImpl: jest.Mock): HttpTransportFactoryPort {
  return { forConnection: jest.fn().mockReturnValue(fetchImpl) } as unknown as HttpTransportFactoryPort;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** The token endpoint is reached through the plugin's own auth transport; stub the global for this call. */
async function withRefusedRefresh<T>(run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = jest
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ error: 'invalid_grant', hint: 'Token has been revoked' }), { status: 400 }),
    ) as unknown as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

describe('FurgonetkaConnectionTesterAdapter', () => {
  it('should report ok with the number of carrier services', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json({ services: [{ id: 1, service: 'dpd' }, { id: 2, service: 'ups' }] }));
    const tester = new FurgonetkaConnectionTesterAdapter(transport(fetchImpl), {});

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: true, outcome: 'ok', status: 200 });
    expect(result.message).toMatch(/2 carrier services/);
    expect((fetchImpl.mock.calls[0] as [string])[0]).toBe('https://api.sandbox.furgonetka.pl/account/services');
  });

  it('should report a revoked token as unauthorized', async () => {
    const fetchImpl = jest
      .fn()
      .mockImplementation(() => Promise.resolve(json({ code: 'access_denied', message: 'Access denied', details: '' }, 401)));
    const lock = {
      acquire: jest.fn().mockResolvedValue('t'),
      release: jest.fn().mockResolvedValue(true),
      extend: jest.fn(),
    } as unknown as SyncLockPort;
    const tester = new FurgonetkaConnectionTesterAdapter(transport(fetchImpl), {
      lock,
      credentialsWriter: { replace: jest.fn() },
    });

    // The forced refresh after the 401 is refused too: the refresh token was revoked.
    const result = await withRefusedRefresh(() => tester.test(connection(), resolver));

    expect(result).toMatchObject({ success: false, outcome: 'unauthorized', status: 401 });
  });

  it('should report a company mismatch as a configuration problem, not as unauthorized', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(json({ code: 'access_denied', message: 'Error company authentication', details: '' }, 401));
    const tester = new FurgonetkaConnectionTesterAdapter(transport(fetchImpl), {});

    const result = await tester.test(connection({ environment: 'sandbox', companyId: 999 }), resolver);

    expect(result).toMatchObject({ success: false, outcome: 'misconfigured' });
    expect(result.message).toMatch(/companyId/);
  });

  it('should report an invalid config as misconfigured without calling Furgonetka', async () => {
    const fetchImpl = jest.fn();
    const tester = new FurgonetkaConnectionTesterAdapter(transport(fetchImpl), {});

    const result = await tester.test(connection({ environment: 'nowhere' }), resolver);

    expect(result).toMatchObject({ success: false, outcome: 'misconfigured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
