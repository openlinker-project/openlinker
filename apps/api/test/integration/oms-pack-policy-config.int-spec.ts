/**
 * OMS pack policy on the connection config (#4393, ADR-045 amendment).
 *
 * `PATCH /connections/:id` replaces `config` whole and runs the plugin's config
 * shape validator, so these assertions prove the round trip, the named 400, that
 * unrelated keys survive, and that only an admin may write.
 *
 * @module apps/api/test/integration
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import { IntegrationTestHarness } from './setup';
import { loginAsAdmin, loginAsOperator } from './helpers/test-auth.helper';

describe('OMS packPolicy config (#4393)', () => {
  let harness: IntegrationTestHarness;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function createOms(token: string): Promise<string> {
    const created = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'OpenLinker OMS',
        platformType: 'openlinker',
        config: { locationSetId: 'default', autoDispatch: { enabled: false, parcelTemplate: 'small' } },
      })
      .expect(201);
    return created.body.id as string;
  }

  it('should round-trip a valid packPolicy and leave every other config key untouched', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const id = await createOms(token);

    const patched = await http
      .patch(`/v1/connections/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        config: {
          locationSetId: 'default',
          autoDispatch: { enabled: false, parcelTemplate: 'small' },
          packPolicy: { doneCheck: 'none', afterDone: 'nextFree', shelf: 'report' },
        },
      })
      .expect(200);

    expect(patched.body.config.packPolicy).toEqual({
      doneCheck: 'none',
      afterDone: 'nextFree',
      shelf: 'report',
    });

    const read = await http.get(`/v1/connections/${id}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(read.body.config.packPolicy.afterDone).toBe('nextFree');
    expect(read.body.config.locationSetId).toBe('default');
    expect(read.body.config.autoDispatch).toEqual({ enabled: false, parcelTemplate: 'small' });
  });

  it('should answer 400 naming config.packPolicy.<field> for an invalid value', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const id = await createOms(token);

    const response = await http
      .patch(`/v1/connections/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { locationSetId: 'default', packPolicy: { afterDone: 'whenever' } } })
      .expect(400);

    expect(JSON.stringify(response.body)).toContain('config.packPolicy.afterDone');
  });

  it('should still save an unrelated change on a connection that has no packPolicy', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const id = await createOms(token);

    await http
      .patch(`/v1/connections/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { locationSetId: 'other', autoDispatch: { enabled: true, defaultWeightGrams: 500 } } })
      .expect(200);
  });

  it('should refuse a packPolicy write from an operator with 403', async () => {
    const http = harness.getHttp();
    const dataSource = harness.getDataSource();
    const adminToken = await loginAsAdmin(http, dataSource);
    const id = await createOms(adminToken);
    const operatorToken = await loginAsOperator(http, dataSource);

    await http
      .patch(`/v1/connections/${id}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ config: { locationSetId: 'default', packPolicy: { shelf: 'report' } } })
      .expect(403);
  });
});
