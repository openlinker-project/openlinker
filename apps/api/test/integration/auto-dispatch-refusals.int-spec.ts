/**
 * Auto-Dispatch Refusals Integration Test (#2729)
 *
 * `GET /connections/:id/auto-dispatch/refusals` over real `sync_jobs`,
 * `shipments` and `order_records` rows: the job filters return what
 * `classifyAutoDispatchJob` expects, and a refusal somebody already dealt with
 * leaves the list.
 *
 * @module apps/api/test/integration
 */
import { randomUUID } from 'node:crypto';

import { SHIPMENT_REPOSITORY_TOKEN } from '@openlinker/core/shipping';
import { OMS_PLATFORM_TYPE } from '@openlinker/oms';

import { createTestOrderRecord } from './fixtures/order.fixtures';
import { createTestSyncJob } from './fixtures/sync-job.fixtures';
import { loginAsOperator, loginAsPacker } from './helpers/test-auth.helper';
import { createTestConnection } from './helpers/test-connection.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

/** The repository ports are off the barrel for `apps/**`; name only what is called. */
interface ShipmentWriter {
  create(input: {
    orderId: string;
    connectionId: string;
    shippingMethod: 'kurier';
    fulfillmentWorkId: string;
  }): Promise<{ id: string }>;
  update(id: string, patch: { status: 'generated'; providerShipmentId: string }): Promise<unknown>;
}

interface RefusalsBody {
  holder: { connectionId: string; holdsWork: boolean; autoDispatchEnabled: boolean };
  needsInput: { workId: string; orderNumber: string | null; code: string; bucket: string }[];
  retrying: { workId: string; code: string; bucket: string; attempts: number }[];
}

describe('Auto-dispatch refusals (#2729)', () => {
  let harness: IntegrationTestHarness;
  let connectionId: string;

  beforeAll(async () => {
    harness = await getTestHarness();
    await resetTestHarness();
  });

  beforeEach(async () => {
    const connection = await createTestConnection(harness.getDataSource(), {
      platformType: OMS_PLATFORM_TYPE,
      name: 'Warehouse packing',
      adapterKey: null as unknown as undefined,
      credentialsRef: '',
      enabledCapabilities: ['FulfillmentExecutor'],
      config: { autoDispatch: { enabled: true } },
    });
    connectionId = connection.id;
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  type JobOverrides = NonNullable<Parameters<typeof createTestSyncJob>[1]>;

  /** One label job for `workId`, on an order of the same suffix. */
  const job = (workId: string, overrides: JobOverrides): Promise<unknown> =>
    createTestSyncJob(harness.getDataSource(), {
      jobType: 'fulfillment.work.autoDispatch',
      connectionId,
      payloadJson: { schemaVersion: 1, workId, orderId: `ol_order_${workId}` },
      ...overrides,
    });

  const refused: JobOverrides = {
    status: 'succeeded',
    outcome: 'business_failure',
    outcomeReason: 'auto_dispatch_no_weight',
    attempts: 1,
  };

  async function read(token: string): Promise<RefusalsBody> {
    const response = await harness
      .getHttp()
      .get(`/v1/connections/${connectionId}/auto-dispatch/refusals`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return response.body as RefusalsBody;
  }

  it('should split a refused, a dead and a retrying job into the two buckets', async () => {
    await job('refused', refused);
    await job('dead', { status: 'dead', attempts: 10, lastError: 'timeout' });
    await job('ladder', { status: 'queued', attempts: 2, lastError: 'timeout' });
    // None of these is a refusal of this connection's labels.
    await job('waiting', { status: 'queued', attempts: 0 });
    await job('bought', { status: 'succeeded', outcome: 'ok' });
    await job('elsewhere', { ...refused, connectionId: randomUUID() });
    await job('other-type', { ...refused, jobType: 'fulfillment.work.dispatch' });

    const body = await read(await loginAsOperator(harness.getHttp(), harness.getDataSource()));

    expect(body.holder).toMatchObject({ connectionId, holdsWork: true, autoDispatchEnabled: true });
    expect(body.needsInput.map((r) => [r.workId, r.code]).sort()).toEqual([
      ['dead', 'purchase-failed'],
      ['refused', 'no-weight'],
    ]);
    expect(body.retrying).toEqual([
      expect.objectContaining({ workId: 'ladder', code: 'purchase-failed', attempts: 2 }),
    ]);
    expect(JSON.stringify(body)).not.toContain('timeout');
  });

  it('should drop a refusal once its work has a label or its order was cancelled', async () => {
    const dataSource = harness.getDataSource();
    const token = await loginAsOperator(harness.getHttp(), dataSource);
    await job('labelled', refused);
    await job('cancelled', refused);
    await job('open', refused);
    await createTestOrderRecord(dataSource, {
      internalOrderId: 'ol_order_cancelled',
      cancelledAt: new Date(),
    });
    const shipments = harness.getApp().get<ShipmentWriter>(SHIPMENT_REPOSITORY_TOKEN);
    const shipment = await shipments.create({
      orderId: 'ol_order_labelled',
      connectionId,
      shippingMethod: 'kurier',
      fulfillmentWorkId: 'labelled',
    });

    // A shipment row the carrier never answered for is not a label.
    expect((await read(token)).needsInput.map((r) => r.workId).sort()).toEqual([
      'labelled',
      'open',
    ]);

    await shipments.update(shipment.id, { status: 'generated', providerShipmentId: 'p-1' });

    expect((await read(token)).needsInput.map((r) => r.workId)).toEqual(['open']);
  });

  it('should refuse a packer and answer 404 for an unknown connection', async () => {
    const http = harness.getHttp();
    const packer = await loginAsPacker(http, harness.getDataSource());
    await http
      .get(`/v1/connections/${connectionId}/auto-dispatch/refusals`)
      .set('Authorization', `Bearer ${packer}`)
      .expect(403);

    const operator = await loginAsOperator(http, harness.getDataSource());
    await http
      .get(`/v1/connections/${randomUUID()}/auto-dispatch/refusals`)
      .set('Authorization', `Bearer ${operator}`)
      .expect(404);
  });
});
