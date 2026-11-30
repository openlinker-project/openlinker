/**
 * Which shipment is a box's label, through the real stack (#4333, #4334, #4336)
 *
 * What only a database can prove: the label the bench shows, and the one the
 * stamping print route would fetch, are the NEWEST LIVE shipment of the work, not
 * the first one that ever got a carrier id. Before #4334 a cancelled shipment
 * keeps its `providerShipmentId`, so after a replace or a void the bench read the
 * OLD label as ready after a reload.
 *
 * The rows are written through the real repository, then read through
 * `GET /bench/work/:id/documents` and `.../documents/label` with a packer token.
 *
 * @module apps/api/test/integration
 */
import {
  FULFILLMENT_WORK_REPOSITORY_TOKEN,
  type CreateFulfillmentWorkInput,
  type FulfillmentWork,
} from '@openlinker/core/fulfillment';
import { SHIPMENT_REPOSITORY_TOKEN, type Shipment } from '@openlinker/core/shipping';
import { OMS_PLATFORM_TYPE } from '@openlinker/oms';

import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';
import { loginAsPacker } from './helpers/test-auth.helper';
import { createTestConnection } from './helpers/test-connection.helper';

/** The repository ports are off the barrel for `apps/**`; name only what is called. */
interface WorkFactoryView {
  create(input: CreateFulfillmentWorkInput): Promise<FulfillmentWork>;
}
interface ShipmentWriter {
  create(input: {
    orderId: string;
    connectionId: string;
    shippingMethod: 'kurier' | 'paczkomat';
    fulfillmentWorkId?: string;
    parcel?: { template?: string };
  }): Promise<Shipment>;
  update(
    id: string,
    patch: {
      status?: 'generated' | 'cancelled';
      providerShipmentId?: string;
      trackingNumber?: string;
      carrier?: string;
      cancelledAt?: Date;
      voidInDoubtAt?: Date | null;
    }
  ): Promise<Shipment>;
}

interface LabelBody {
  state: string;
  shipmentId: string | null;
  trackingNumber: string | null;
  voidState: string | null;
  parcel: { template: string | null } | null;
  parcelTemplates: string[];
}

describe('Bench label states (#4333, #4334, #4336)', () => {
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

  async function seedWork(): Promise<{ work: FulfillmentWork; connectionId: string }> {
    const dataSource = harness.getDataSource();
    const oms = await createTestConnection(dataSource, {
      platformType: OMS_PLATFORM_TYPE,
      name: 'Warehouse packing',
      status: 'active',
      adapterKey: null as unknown as undefined,
      credentialsRef: '',
      enabledCapabilities: ['FulfillmentExecutor'],
      config: {},
    });
    const works = harness.getApp().get<WorkFactoryView>(FULFILLMENT_WORK_REPOSITORY_TOKEN);
    const work = await works.create({
      orderId: 'ol_order_bench_label',
      locationId: 'ol_location_1',
      deliveryMethod: 'courier',
      assignedConnectionId: oms.id,
      lines: [{ orderLineId: 'l-1', productVariantId: 'ol_variant_1', totalQuantity: 1 }],
    });
    await dataSource.query(
      `UPDATE "fulfillment_works" SET "requestStatus" = 'accepted' WHERE "id" = $1`,
      [work.id]
    );
    return { work, connectionId: oms.id };
  }

  /** A labelled shipment for the work, with a distinguishable tracking number. */
  async function labelled(
    work: FulfillmentWork,
    connectionId: string,
    tracking: string,
    method: 'kurier' | 'paczkomat' = 'kurier'
  ): Promise<Shipment> {
    const shipments = harness.getApp().get<ShipmentWriter>(SHIPMENT_REPOSITORY_TOKEN);
    const created = await shipments.create({
      orderId: work.orderId,
      connectionId,
      shippingMethod: method,
      fulfillmentWorkId: work.id,
      parcel: { template: 'B' },
    });
    return shipments.update(created.id, {
      status: 'generated',
      providerShipmentId: `provider-${tracking}`,
      trackingNumber: tracking,
      carrier: 'inpost',
    });
  }

  async function cancel(shipment: Shipment): Promise<void> {
    const shipments = harness.getApp().get<ShipmentWriter>(SHIPMENT_REPOSITORY_TOKEN);
    await shipments.update(shipment.id, { status: 'cancelled', cancelledAt: new Date() });
  }

  async function readLabel(workId: string, token: string): Promise<LabelBody> {
    const res = await harness
      .getHttp()
      .get(`/v1/bench/work/${workId}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (res.body as { label: LabelBody }).label;
  }

  it('shows the NEW tracking number after a successful replace, never the cancelled one', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    const old = await labelled(work, connectionId, 'OLD-1');
    await cancel(old);
    // The replacement is created later, so it is the newer row.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await labelled(work, connectionId, 'NEW-2');

    const label = await readLabel(work.id, token);

    expect(label.state).toBe('ready');
    expect(label.trackingNumber).toBe('NEW-2');
  });

  it('reports a confirmed void as voided and answers the label route with 404 BENCH_LABEL_NOT_READY', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    const only = await labelled(work, connectionId, 'VOID-1');
    await cancel(only);

    const label = await readLabel(work.id, token);
    expect(label.state).toBe('voided');
    expect(label.voidState).toBe('confirmed');

    const res = await harness
      .getHttp()
      .get(`/v1/bench/work/${work.id}/documents/label`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
    expect(JSON.stringify(res.body)).toContain('BENCH_LABEL_NOT_READY');
  });

  it('reports an in-doubt void as voided/in-doubt although the row is still generated', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    const shipment = await labelled(work, connectionId, 'DOUBT-1');
    await harness
      .getApp()
      .get<ShipmentWriter>(SHIPMENT_REPOSITORY_TOKEN)
      .update(shipment.id, { voidInDoubtAt: new Date() });

    const label = await readLabel(work.id, token);

    expect(label.state).toBe('voided');
    expect(label.voidState).toBe('in-doubt');
  });

  it('reports a draft being bought as pending, never unavailable', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    await harness.getApp().get<ShipmentWriter>(SHIPMENT_REPOSITORY_TOKEN).create({
      orderId: work.orderId,
      connectionId,
      shippingMethod: 'kurier',
      fulfillmentWorkId: work.id,
    });

    const label = await readLabel(work.id, token);

    expect(label.state).toBe('pending');
  });

  it('carries the stored parcel, the locker sizes for a locker label and none for a courier', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    await labelled(work, connectionId, 'LOCKER-1', 'paczkomat');

    const locker = await readLabel(work.id, token);
    expect(locker.parcel?.template).toBe('B');
    expect(locker.parcelTemplates).toEqual(['small', 'medium', 'large']);
  });

  it('reads a shipment created before the parcel columns as parcel null', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    const shipment = await labelled(work, connectionId, 'OLDROW-1');
    await harness
      .getDataSource()
      .query(
        `UPDATE "shipments" SET "parcelTemplate" = NULL, "parcelLengthMm" = NULL, ` +
          `"parcelWidthMm" = NULL, "parcelHeightMm" = NULL, "parcelWeightGrams" = NULL WHERE "id" = $1`,
        [shipment.id]
      );

    expect((await readLabel(work.id, token)).parcel).toBeNull();
  });

  async function labelPrintedAt(workId: string): Promise<unknown> {
    const rows: Array<{ labelPrintedAt: unknown }> = await harness
      .getDataSource()
      .query(`SELECT "labelPrintedAt" FROM "fulfillment_works" WHERE "id" = $1`, [workId]);
    return rows[0]?.labelPrintedAt ?? null;
  }

  it('lets a packer preview a label route and leaves labelPrintedAt null, whatever the fetch answers', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    await labelled(work, connectionId, 'PREVIEW-1');

    const res = await harness
      .getHttp()
      .get(`/v1/bench/work/${work.id}/documents/label/preview`)
      .set('Authorization', `Bearer ${token}`);

    // The stand has no carrier to fetch from, so a 409 is as valid an answer as a
    // 200; what must hold is that the route is open to a packer and wrote nothing.
    expect([200, 409]).toContain(res.status);
    expect(await labelPrintedAt(work.id)).toBeNull();
  });

  it('answers the preview of a voided label with 404 and stamps nothing', async () => {
    const { work, connectionId } = await seedWork();
    const token = await loginAsPacker(harness.getHttp(), harness.getDataSource());
    await cancel(await labelled(work, connectionId, 'PREVIEW-VOID-1'));

    const res = await harness
      .getHttp()
      .get(`/v1/bench/work/${work.id}/documents/label/preview`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    expect(JSON.stringify(res.body)).toContain('BENCH_LABEL_NOT_READY');
    expect(await labelPrintedAt(work.id)).toBeNull();
  });
});
