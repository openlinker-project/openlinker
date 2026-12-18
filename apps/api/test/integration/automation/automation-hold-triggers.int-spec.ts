/**
 * Automation hold triggers (#4412)
 *
 * Placing and releasing a hold through the admin routes fires T1 / T2, so a rule
 * on either trigger produces a recorded run. The runs are the observable: the
 * rule's e-mail step has no mailer in the harness and fails, which is still a
 * recorded firing - what matters here is that the emission edge exists and the
 * module graph boots without a cycle.
 *
 * @module apps/api/test/integration/automation
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from '../setup';
import type { IntegrationTestHarness } from '../setup';
import { loginAsAdmin } from '../helpers/test-auth.helper';

const ORDER_ID = 'ol_order_hold_trigger';

function rule(trigger: string): Record<string, unknown> {
  return {
    name: `On ${trigger}`,
    trigger,
    triggerConfig: {},
    conditions: [],
    actions: [
      { action: 'send-email', recipient: { kind: 'address', address: 'ops@example.com' }, subject: 'S', body: 'B' },
    ],
    isActive: true,
    effectiveFrom: '2020-01-01',
    effectiveTo: null,
  };
}

describe('Automation hold triggers', () => {
  let harness: IntegrationTestHarness;
  let token: string;

  beforeAll(async () => {
    harness = await getTestHarness();
    token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
  });

  afterEach(async () => {
    await harness.getDataSource().query('DELETE FROM automation_runs');
  });

  afterAll(async () => {
    await resetTestHarness();
    await teardownTestHarness();
  });

  it('should record a run for order.hold.placed and order.hold.released', async () => {
    const http = harness.getHttp();
    const ds = harness.getDataSource();
    await ds.query(
      `INSERT INTO order_records
         ("internalOrderId", "sourceConnectionId", "orderSnapshot", "syncStatus", "recordStatus",
          "placedAt", "currency", "totalAmount")
       VALUES ($1, '11111111-1111-1111-1111-111111111111', '{}'::jsonb, '[]'::jsonb, 'ready',
               now(), 'PLN', 100)`,
      [ORDER_ID],
    );
    for (const trigger of ['order.hold.placed', 'order.hold.released']) {
      await http
        .post('/v1/automations')
        .set('Authorization', `Bearer ${token}`)
        .send(rule(trigger))
        .expect(201);
    }

    const placed = await http
      .post(`/v1/orders/${ORDER_ID}/holds`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'operator' })
      .expect(201);
    const holdId = (placed.body.id ?? placed.body.hold?.id) as string;

    await http
      .post(`/v1/orders/${ORDER_ID}/holds/${holdId}/release`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(200);

    const runs = (await ds.query(
      `SELECT "trigger" FROM automation_runs WHERE "subjectId" = $1`,
      [ORDER_ID],
    )) as { trigger: string }[];
    expect(runs.map((r) => r.trigger).sort()).toEqual(['order.hold.placed', 'order.hold.released']);
  });
});
