/**
 * InPost Von Halsky Connection Tester - unit tests
 *
 * Runs the real client, token provider and policies over a scripted transport.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import type { ConnectionTestResult } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';

import {
  ACCESS_TOKEN,
  answer,
  API_URL,
  caught,
  CLIENT_ID,
  CLIENT_SECRET,
  connectionFixture,
  credentialsResolver,
  login,
  ORGANIZATION_ID,
  scriptedFetch,
  STAGE_ERRORS,
  type FetchMock,
} from '../../../__tests__/vonhalsky-test.helper';
import { createVonHalskyTokenStore } from '../../http/vonhalsky-access-token.provider';
import { buildVonHalskyClient } from '../../http/vonhalsky-client.builder';
import { vonHalskyOrganizationPath } from '../../http/vonhalsky-http-client.interface';
import { VonHalskyConnectionTesterAdapter } from '../vonhalsky-connection-tester.adapter';

const BUYER_EMAIL = 'jan.kowalski@example.com';

function tester(fetchMock: FetchMock): {
  adapter: VonHalskyConnectionTesterAdapter;
  forConnection: jest.Mock;
} {
  const forConnection = jest.fn().mockReturnValue(fetchMock);
  const http = { forConnection } as unknown as HttpTransportFactoryPort;
  return { adapter: new VonHalskyConnectionTesterAdapter(http), forConnection };
}

const run = (...script: Array<Response | Error>): Promise<ConnectionTestResult> =>
  tester(scriptedFetch(...script)).adapter.test(connectionFixture(), credentialsResolver());

describe('VonHalskyConnectionTesterAdapter', () => {
  it('should pass, keep the order out of the result and say what it did not check', async () => {
    const fetchMock = scriptedFetch(login(), answer(200, { data: [{ customer: BUYER_EMAIL }] }));
    const { adapter, forConnection } = tester(fetchMock);
    const connection = connectionFixture();
    const result = await adapter.test(connection, credentialsResolver());

    expect(result).toMatchObject({ success: true, status: 200, outcome: 'ok' });
    expect(result.permissions?.unchecked).toEqual([
      { kind: 'write-access', label: 'api:offers:write, api:orders:write' },
    ]);
    expect(JSON.stringify(result)).not.toContain(BUYER_EMAIL);
    expect(fetchMock.mock.calls[1][0]).toBe(
      `${API_URL}/v1/organizations/${ORGANIZATION_ID}/orders?limit=1`,
    );
    expect(forConnection.mock.calls).toEqual([[connection]]);
  });

  it('should log in again for every test, so a revoked secret cannot hide', async () => {
    const page = (): Response => answer(200, { data: [] });
    const fetchMock = scriptedFetch(login(), page(), STAGE_ERRORS.rejectedKeys());
    const { adapter } = tester(fetchMock);
    const connection = connectionFixture();

    await expect(adapter.test(connection, credentialsResolver())).resolves.toMatchObject({ success: true });
    await expect(adapter.test(connection, credentialsResolver())).resolves.toMatchObject({
      success: false,
      outcome: 'unauthorized',
    });
  });

  it('should tell a wrong secret, a wrong organization and a missing scope apart', async () => {
    const wrongSecret = await run(STAGE_ERRORS.rejectedKeys());
    const wrongOrganization = await run(login(), STAGE_ERRORS.wrongOrganization());
    const missingScope = await run(login(), STAGE_ERRORS.missingScope());

    expect(wrongSecret).toMatchObject({ success: false, status: 401, outcome: 'unauthorized' });
    expect(wrongOrganization).toMatchObject({ success: false, status: 403, outcome: 'misconfigured' });
    expect(wrongOrganization.message).toContain('Organization ID');
    expect(missingScope).toMatchObject({
      success: false,
      status: 403,
      outcome: 'missing-permissions',
      permissions: { missing: [{ code: 'api:orders:read', access: 'read' }] },
    });
  });

  it.each([
    ['a login that refuses the scopes', [answer(400, { error: 'invalid_scope' })], 'missing-permissions'],
    ['another refusal', [login(), STAGE_ERRORS.wrongData()], 'unexpected-status'],
    ['a server error, without repeating it', [login(), answer(500)], 'unexpected-status'],
    ['no answer', [new TypeError('fetch failed')], 'unreachable'],
    ['an unreadable login', [answer(200, {})], 'failed'],
  ])('should report %s', async (_name, script, outcome) => {
    await expect(run(...script)).resolves.toMatchObject({ success: false, outcome });
  });

  it.each([
    ['config', { config: { environment: 'stage' } }, undefined],
    ['credentials reference', { credentialsRef: '' }, undefined],
    ['stored credentials', {}, { clientId: CLIENT_ID }],
  ])('should call a bad %s misconfigured, without a request', async (_name, overrides, stored) => {
    const fetchMock = scriptedFetch();
    const result = await tester(fetchMock).adapter.test(
      connectionFixture(overrides),
      credentialsResolver(stored),
    );
    expect(result.outcome).toBe('misconfigured');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Von Halsky secrets and buyer data', () => {
  it('should appear in no log line, error or test result', async () => {
    const seen: string[] = [];
    for (const level of ['log', 'debug', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        seen.push(args.map(String).join(' '));
      });
    }
    const refusal = (): Response =>
      answer(400, { errorCode: 'BAD', details: [{ field: 'email', detail: `${BUYER_EMAIL} is wrong` }] });
    const path = vonHalskyOrganizationPath(ORGANIZATION_ID, '/orders');

    const { client } = await buildVonHalskyClient(
      connectionFixture(),
      credentialsResolver(),
      scriptedFetch(login(), answer(500, { message: BUYER_EMAIL }), refusal()) as unknown as typeof fetch,
      createVonHalskyTokenStore(),
      { readRetryDelaysMs: [0] },
    );
    const repeatedRead = (await caught(client.get(path))) as Error;
    seen.push(repeatedRead.message, String(repeatedRead.stack));
    seen.push(JSON.stringify(await run(STAGE_ERRORS.rejectedKeys())));
    seen.push(JSON.stringify(await run(login(), refusal())));

    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
    expect(seen.some((line) => line.includes('next try in'))).toBe(true);
    for (const secret of [CLIENT_SECRET, ACCESS_TOKEN, basic, BUYER_EMAIL]) {
      expect(seen.filter((line) => line.includes(secret))).toEqual([]);
    }
    jest.restoreAllMocks();
  });
});
