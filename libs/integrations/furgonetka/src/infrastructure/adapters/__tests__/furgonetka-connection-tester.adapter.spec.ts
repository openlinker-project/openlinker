/**
 * FurgonetkaConnectionTesterAdapter - unit tests
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { SyncLockPort } from '@openlinker/core/sync';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { FurgonetkaConnectionTesterAdapter } from '../furgonetka-connection-tester.adapter';

function connection(
  config: Record<string, unknown> = { environment: 'sandbox' },
  enabledCapabilities: string[] = [],
): Connection {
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
    enabledCapabilities,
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

/** Answers `/account/services` and `/account/balance` by path. */
function account(
  services: ReadonlyArray<{ id: number; service: string; name?: string }>,
  balance: Record<string, unknown> = { balance: 120.5, credit_usage: null },
): jest.Mock {
  return jest
    .fn()
    .mockImplementation((url: string) =>
      Promise.resolve(json(url.includes('/account/balance') ? balance : { services })),
    );
}

const ACCOUNT_SERVICES = [
  { id: 1, service: 'dpd', name: 'DPD' },
  { id: 2, service: 'inpost', name: 'InPost Paczkomaty' },
];

describe('FurgonetkaConnectionTesterAdapter', () => {
  it('should report ok with the number of carrier services', async () => {
    const fetchImpl = account(ACCOUNT_SERVICES);
    const tester = new FurgonetkaConnectionTesterAdapter(transport(fetchImpl), {});

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: true, outcome: 'ok', status: 200 });
    expect(result.message).toMatch(/2 carrier services/);
    expect((fetchImpl.mock.calls[0] as [string])[0]).toBe('https://api.sandbox.furgonetka.pl/account/services');
    expect((fetchImpl.mock.calls[1] as [string])[0]).toBe('https://api.sandbox.furgonetka.pl/account/balance?items=1');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('should pass with only terms acceptance unchecked when every default service is on the account', async () => {
    const tester = new FurgonetkaConnectionTesterAdapter(transport(account(ACCOUNT_SERVICES)), {});

    const result = await tester.test(
      connection({ environment: 'sandbox', defaultServices: { kurier: 'dpd', pickup: '2' } }, ['ShippingProviderManager']),
      resolver,
    );

    expect(result).toMatchObject({ success: true, outcome: 'ok' });
    expect(result.permissions).toEqual({ missing: [], optional: [], unchecked: [{ kind: 'terms-acceptance' }] });
  });

  it('should report missing-permissions naming each default service when they are not on the account', async () => {
    const tester = new FurgonetkaConnectionTesterAdapter(transport(account(ACCOUNT_SERVICES)), {});

    const result = await tester.test(
      connection({ environment: 'sandbox', defaultServices: { kurier: 'gls', pickup: '999' } }, ['ShippingProviderManager']),
      resolver,
    );

    expect(result).toMatchObject({ success: false, outcome: 'missing-permissions' });
    expect(result.permissions?.missing).toEqual([
      { code: 'gls', label: 'gls', access: 'write', capability: 'ShippingProviderManager' },
      { code: '999', label: '999', access: 'write', capability: 'ShippingProviderManager' },
    ]);
    expect(result.message).toMatch(/gls/);
    expect(result.message).toMatch(/999/);
  });

  it('should not require the default services when the shipping capability is disabled', async () => {
    const tester = new FurgonetkaConnectionTesterAdapter(transport(account(ACCOUNT_SERVICES)), {});

    const result = await tester.test(
      connection({ environment: 'sandbox', defaultServices: { kurier: 'gls' } }, ['SomeOtherCapability']),
      resolver,
    );

    expect(result).toMatchObject({ success: true, outcome: 'ok' });
    expect(result.permissions?.missing).toEqual([]);
  });

  it('should list the account balance as unchecked without failing when the balance is empty and no credit is left', async () => {
    const tester = new FurgonetkaConnectionTesterAdapter(
      transport(account(ACCOUNT_SERVICES, { balance: 0, credit_usage: { amount_left: 0 } })),
      {},
    );

    const result = await tester.test(connection(), resolver);

    expect(result).toMatchObject({ success: true, outcome: 'ok' });
    expect(result.permissions?.unchecked).toEqual([{ kind: 'terms-acceptance' }, { kind: 'account-balance' }]);
  });

  it('should not flag the balance when an empty balance still has credit left', async () => {
    const tester = new FurgonetkaConnectionTesterAdapter(
      transport(account(ACCOUNT_SERVICES, { balance: -10, credit_usage: { amount_left: 500 } })),
      {},
    );

    const result = await tester.test(connection(), resolver);

    expect(result.permissions?.unchecked).toEqual([{ kind: 'terms-acceptance' }]);
  });

  it('should fail with unexpected-status, not missing permissions, when the balance read answers 5xx', async () => {
    const fetchImpl = jest
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          url.includes('/account/balance')
            ? json({ code: 'server_error', message: 'Internal error', details: '' }, 500)
            : json({ services: ACCOUNT_SERVICES }),
        ),
      );
    const tester = new FurgonetkaConnectionTesterAdapter(transport(fetchImpl), {});

    const result = await tester.test(
      connection({ environment: 'sandbox', defaultServices: { kurier: 'gls' } }, ['ShippingProviderManager']),
      resolver,
    );

    expect(result.success).toBe(false);
    expect(result.outcome).not.toBe('missing-permissions');
    expect(result.permissions).toBeUndefined();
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
