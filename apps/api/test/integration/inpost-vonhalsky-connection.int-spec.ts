/**
 * InPost Von Halsky plugin - API host boot and connection test (#4689)
 *
 * Boots the real API container, reads the plugin's registrations back out of
 * the host registries, then creates and tests a connection over HTTP. Only the
 * outbound calls to InPost are stubbed (`global.fetch`). The stubbed error
 * bodies are the ones InPost Stage sent (#4658).
 *
 * @module apps/api/test/integration
 */
import type {
  AdapterMetadata,
  ConnectionConfigShapeValidatorRegistryService,
  ConnectionCredentialsShapeValidatorRegistryService,
  ConnectionTesterRegistryService,
} from '@openlinker/core/integrations';
import {
  ADAPTER_REGISTRY_TOKEN,
  CONNECTION_CONFIG_SHAPE_VALIDATOR_REGISTRY_TOKEN,
  CONNECTION_CREDENTIALS_SHAPE_VALIDATOR_REGISTRY_TOKEN,
  CONNECTION_TESTER_REGISTRY_TOKEN,
} from '@openlinker/core/integrations';
import type {
  AuthFailureClassifierRegistryService,
  RetryClassifierRegistryService,
} from '@openlinker/core/sync';
import {
  AUTH_FAILURE_CLASSIFIER_REGISTRY_TOKEN,
  RETRY_CLASSIFIER_REGISTRY_TOKEN,
} from '@openlinker/core/sync';
import {
  VONHALSKY_ADAPTER_KEY,
  VONHALSKY_PLATFORM_TYPE,
} from '@openlinker/integrations-inpost-vonhalsky';

import { loginAsAdmin } from './helpers/test-auth.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

const ORGANIZATION_ID = '0cd818aa-bd74-4094-bc91-14c520cfed62';
const CLIENT_SECRET = 'von-halsky-client-secret';
const TOKEN_URL = 'https://stage-account.inpost-group.com/oauth2/token';
const ORDERS_URL = `https://stage-api.inpost-group.com/inpsa/v1/organizations/${ORGANIZATION_ID}/orders?limit=1`;

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

const acceptedLogin = (): Response =>
  json(200, { access_token: 'von-halsky-token', expires_in: 599, token_type: 'Bearer' });

describe('InPost Von Halsky connection (#4689)', () => {
  let harness: IntegrationTestHarness;
  const originalFetch = global.fetch;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  function get<T>(token: symbol): T {
    return harness.getApp().get<T>(token, { strict: false });
  }

  /** Answers the login and the order read. Any other outbound call fails the test. */
  function stubInPost(answers: { login: () => Response; orders?: () => Response }): jest.Mock {
    const stub = jest.fn((input: unknown): Promise<Response> => {
      const url = String(input);
      if (url === TOKEN_URL) {
        return Promise.resolve(answers.login());
      }
      if (url === ORDERS_URL && answers.orders !== undefined) {
        return Promise.resolve(answers.orders());
      }
      return Promise.reject(new Error(`Unexpected outbound call: ${url}`));
    });
    global.fetch = stub as unknown as typeof fetch;
    return stub;
  }

  function connectionBody(config: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      name: 'Von Halsky Stage',
      platformType: VONHALSKY_PLATFORM_TYPE,
      config: { environment: 'stage', organizationId: ORGANIZATION_ID, ...config },
      credentials: { clientId: 'von-halsky-client-id', clientSecret: CLIENT_SECRET },
    };
  }

  async function createConnection(): Promise<{ id: string; token: string }> {
    const token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
    const response = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send(connectionBody())
      .expect(201);
    return { id: (response.body as { id: string }).id, token };
  }

  async function testConnection(): Promise<Record<string, unknown>> {
    const { id, token } = await createConnection();
    const response = await harness
      .getHttp()
      .post(`/v1/connections/${id}/test`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(JSON.stringify(response.body)).not.toContain(CLIENT_SECRET);
    return response.body as Record<string, unknown>;
  }

  it('should register the manifest, the tester, both validators and both classifiers', async () => {
    const adapters = await get<{ listAdapters: () => Promise<AdapterMetadata[]> }>(
      ADAPTER_REGISTRY_TOKEN
    ).listAdapters();
    expect(adapters.find((adapter) => adapter.adapterKey === VONHALSKY_ADAPTER_KEY)).toMatchObject({
      platformType: VONHALSKY_PLATFORM_TYPE,
      supportedCapabilities: [
        'OfferManager',
        'OrderSource',
        'OrderCancelPreflight',
        'ReturnSourceReader',
        'ReturnDecliner',
        'RefundPaymentReader',
        'ComplaintResponder',
      ],
    });

    const registries = [
      get<ConnectionTesterRegistryService>(CONNECTION_TESTER_REGISTRY_TOKEN),
      get<ConnectionConfigShapeValidatorRegistryService>(
        CONNECTION_CONFIG_SHAPE_VALIDATOR_REGISTRY_TOKEN
      ),
      get<ConnectionCredentialsShapeValidatorRegistryService>(
        CONNECTION_CREDENTIALS_SHAPE_VALIDATOR_REGISTRY_TOKEN
      ),
      get<RetryClassifierRegistryService>(RETRY_CLASSIFIER_REGISTRY_TOKEN),
      get<AuthFailureClassifierRegistryService>(AUTH_FAILURE_CLASSIFIER_REGISTRY_TOKEN),
    ];
    expect(registries.map((registry) => registry.has(VONHALSKY_ADAPTER_KEY))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it('should create a connection and keep the secret out of the answer', async () => {
    const token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
    const response = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send(connectionBody())
      .expect(201);

    expect(response.body).toMatchObject({
      platformType: VONHALSKY_PLATFORM_TYPE,
      config: { environment: 'stage', organizationId: ORGANIZATION_ID },
    });
    expect(JSON.stringify(response.body)).not.toContain(CLIENT_SECRET);
  });

  it('should name the field when the organization id is not a UUID', async () => {
    const token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
    const response = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send(connectionBody({ organizationId: 'not-a-uuid' }))
      .expect(400);

    expect((response.body as { fields: Array<{ path: string }> }).fields).toEqual([
      expect.objectContaining({ path: 'organizationId' }),
    ]);
  });

  it('should refuse credentials without a client secret', async () => {
    const token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
    await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...connectionBody(), credentials: { clientId: 'von-halsky-client-id' } })
      .expect(400);
  });

  it('should pass the connection test when InPost accepts the login and the organization', async () => {
    const stub = stubInPost({ login: acceptedLogin, orders: () => json(200, { data: [] }) });
    expect(await testConnection()).toMatchObject({ success: true, outcome: 'ok' });
    expect(stub).toHaveBeenCalledTimes(2);
  });

  it('should report a wrong secret as unauthorized', async () => {
    stubInPost({ login: () => json(401, { error: 'invalid_client' }) });
    expect(await testConnection()).toMatchObject({ success: false, outcome: 'unauthorized' });
  });

  it('should report a foreign organization as misconfigured', async () => {
    stubInPost({ login: acceptedLogin, orders: () => json(403) });
    expect(await testConnection()).toMatchObject({ success: false, outcome: 'misconfigured' });
  });

  it('should report a missing scope as missing permissions', async () => {
    stubInPost({
      login: acceptedLogin,
      orders: () => json(403, { errorCode: 'FORBIDDEN', errorMessage: 'Access Denied' }),
    });
    expect(await testConnection()).toMatchObject({
      success: false,
      outcome: 'missing-permissions',
    });
  });
});
