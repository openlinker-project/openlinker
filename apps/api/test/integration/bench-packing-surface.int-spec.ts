/**
 * The packer's bench surface, through the real stack (#4364, #4365, #4368, #4369, #4371)
 *
 * What only a database and the real guards can prove for the redesign's writes: the gift flag
 * round-trips from the order to the parcel, the packing-slip download stamps `slipPrintedAt`
 * once, a scan of a line with open packing steps is refused `steps-pending` until the steps are
 * ticked (ticks are idempotent and reset on reopen), and a packer's hold / office note land on
 * the parcel without a way to release one.
 *
 * @module apps/api/test/integration
 */
import {
  FULFILLMENT_WORK_REPOSITORY_TOKEN,
  type CreateFulfillmentWorkInput,
  type FulfillmentWork,
} from '@openlinker/core/fulfillment';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { OMS_PLATFORM_TYPE } from '@openlinker/oms';

import { createTestOrderRecord } from './fixtures/order.fixtures';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';
import { loginAsAdmin, loginAsPacker } from './helpers/test-auth.helper';
import { createTestConnection } from './helpers/test-connection.helper';

interface WorkFactoryView {
  create(input: CreateFulfillmentWorkInput): Promise<FulfillmentWork>;
}

interface ParcelBody {
  workId: string;
  version: number;
  isGiftOrder?: boolean;
  slipPrintedAt: string | null;
  holdReason: string | null;
  packerNotes?: Array<{ kind?: string }>;
  lines: Array<{
    workLineId: string;
    packingSteps?: Array<{ index: number; text: string; tickedAt: string | null }>;
  }>;
}

describe('Bench packing surface (#4364, #4365, #4368, #4369, #4371)', () => {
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

  async function seed(): Promise<{ work: FulfillmentWork; orderId: string; productId: string; variantId: string }> {
    const dataSource = harness.getDataSource();
    const oms = await createTestConnection(dataSource, {
      platformType: OMS_PLATFORM_TYPE,
      name: 'Warehouse packing',
      status: 'active',
      adapterKey: null as unknown as undefined,
      credentialsRef: '',
      enabledCapabilities: ['FulfillmentExecutor'],
      // Something must claim sourcing, or the work list reports routing-off instead of work.
      config: { sourcingAuthority: { enabled: true, isPrimary: true } },
    });
    const order = await createTestOrderRecord(dataSource, {
      internalOrderId: 'ol_order_packing_surface',
      recordStatus: 'ready',
    });
    const product = await dataSource.getRepository(ProductOrmEntity).save(
      dataSource.getRepository(ProductOrmEntity).create({
        id: 'ol_product_packing_surface',
        name: 'Ceramic mug',
        sku: 'MUG',
        price: 10,
        currency: null,
        description: null,
        images: null,
      })
    );
    const variant = await dataSource.getRepository(ProductVariantOrmEntity).save(
      dataSource.getRepository(ProductVariantOrmEntity).create({
        id: 'ol_variant_packing_surface',
        productId: product.id,
        sku: 'MUG-1',
        attributes: null,
        ean: '5901234123457',
        gtin: null,
        price: 10,
      })
    );
    const works = harness.getApp().get<WorkFactoryView>(FULFILLMENT_WORK_REPOSITORY_TOKEN);
    const work = await works.create({
      orderId: order.internalOrderId,
      locationId: 'ol_location_1',
      deliveryMethod: 'courier',
      assignedConnectionId: oms.id,
      lines: [{ orderLineId: 'l-1', productVariantId: variant.id, totalQuantity: 1 }],
    });
    await dataSource.query(
      `UPDATE "fulfillment_works" SET "requestStatus" = 'accepted' WHERE "id" = $1`,
      [work.id]
    );
    return { work, orderId: order.internalOrderId, productId: product.id, variantId: variant.id };
  }

  async function parcel(workId: string, token: string): Promise<ParcelBody> {
    const res = await harness
      .getHttp()
      .get(`/v1/bench/work/${workId}/parcel`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return res.body as ParcelBody;
  }

  it('carries the gift flag from the order to the parcel, and sets it back (#4368)', async () => {
    const { work, orderId } = await seed();
    const http = harness.getHttp();
    const admin = await loginAsAdmin(http, harness.getDataSource());
    const packer = await loginAsPacker(http, harness.getDataSource());

    expect((await parcel(work.id, packer)).isGiftOrder).toBeFalsy();

    await http
      .patch(`/v1/orders/${orderId}/gift`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ isGiftOrder: true })
      .expect(200);
    expect((await parcel(work.id, packer)).isGiftOrder).toBe(true);

    // Idempotent: setting the current value succeeds.
    await http
      .patch(`/v1/orders/${orderId}/gift`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ isGiftOrder: true })
      .expect(200);
    await http
      .patch(`/v1/orders/${orderId}/gift`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ isGiftOrder: false })
      .expect(200);
    expect((await parcel(work.id, packer)).isGiftOrder).toBeFalsy();
  });

  it('refuses the gift flag to a packer (#4368)', async () => {
    const { orderId } = await seed();
    const packer = await loginAsPacker(harness.getHttp(), harness.getDataSource());

    await harness
      .getHttp()
      .patch(`/v1/orders/${orderId}/gift`)
      .set('Authorization', `Bearer ${packer}`)
      .send({ isGiftOrder: true })
      .expect(403);
  });

  it('stamps slipPrintedAt on the first packing-slip download and keeps the first instant (#4369)', async () => {
    const { work, orderId } = await seed();
    const http = harness.getHttp();
    const admin = await loginAsAdmin(http, harness.getDataSource());
    const packer = await loginAsPacker(http, harness.getDataSource());
    await http
      .patch(`/v1/orders/${orderId}/gift`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ isGiftOrder: true })
      .expect(200);
    expect((await parcel(work.id, packer)).slipPrintedAt).toBeNull();

    const res = await http
      .get(`/v1/bench/work/${work.id}/documents/packing-slip`)
      .set('Authorization', `Bearer ${packer}`)
      .expect(200);
    expect(res.headers['content-type']).toContain('application/pdf');

    const first = (await parcel(work.id, packer)).slipPrintedAt;
    expect(first).not.toBeNull();

    await http
      .get(`/v1/bench/work/${work.id}/documents/packing-slip`)
      .set('Authorization', `Bearer ${packer}`)
      .expect(200);
    expect((await parcel(work.id, packer)).slipPrintedAt).toBe(first);
  });

  it('refuses a scan with steps-pending until every step is ticked, and ticks are idempotent (#4371)', async () => {
    const { work, productId } = await seed();
    const http = harness.getHttp();
    const admin = await loginAsAdmin(http, harness.getDataSource());
    const packer = await loginAsPacker(http, harness.getDataSource());
    await http
      .put(`/v1/products/${productId}/packing-steps`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ steps: [{ text: 'Wrap in foil' }, { text: 'Fragile sticker' }] })
      .expect(200);

    const opened = await parcel(work.id, packer);
    const lineId = opened.lines[0].workLineId;
    expect(opened.lines[0].packingSteps?.map((step) => step.tickedAt)).toEqual([null, null]);

    const refused = await http
      .post(`/v1/bench/work/${work.id}/verifications`)
      .set('Authorization', `Bearer ${packer}`)
      .send({ workLineId: lineId, gestureId: 'g-steps-1' })
      .expect(201);
    expect(refused.body).toMatchObject({ outcome: 'refused', reason: 'steps-pending' });

    for (const index of [0, 0, 1]) {
      await http
        .post(`/v1/bench/work/${work.id}/lines/${lineId}/steps/${index}/tick`)
        .set('Authorization', `Bearer ${packer}`)
        .expect(201);
    }
    const ticked = await parcel(work.id, packer);
    expect(ticked.lines[0].packingSteps?.every((step) => step.tickedAt !== null)).toBe(true);

    const accepted = await http
      .post(`/v1/bench/work/${work.id}/verifications`)
      .set('Authorization', `Bearer ${packer}`)
      .send({ workLineId: lineId, gestureId: 'g-steps-2' })
      .expect(201);
    expect((accepted.body as { outcome: string }).outcome).not.toBe('refused');
  });

  it('un-ticks a step the office rewrote while the parcel is open, and a re-tick counts (#4371)', async () => {
    const { work, productId } = await seed();
    const http = harness.getHttp();
    const admin = await loginAsAdmin(http, harness.getDataSource());
    const packer = await loginAsPacker(http, harness.getDataSource());
    const setSteps = (texts: string[]) =>
      http
        .put(`/v1/products/${productId}/packing-steps`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ steps: texts.map((text) => ({ text })) })
        .expect(200);
    await setSteps(['Wrap in foil', 'Fragile sticker']);
    const lineId = (await parcel(work.id, packer)).lines[0].workLineId;
    const tick = (index: number) =>
      http
        .post(`/v1/bench/work/${work.id}/lines/${lineId}/steps/${index}/tick`)
        .set('Authorization', `Bearer ${packer}`)
        .expect(201);
    await tick(0);

    await setSteps(['Fragile sticker', 'Wrap in foil']);
    const reordered = await parcel(work.id, packer);
    expect(reordered.lines[0].packingSteps?.map((step) => step.tickedAt)).toEqual([null, null]);

    await tick(0);
    const reticked = await parcel(work.id, packer);
    expect(reticked.lines[0].packingSteps?.[0]?.tickedAt).not.toBeNull();
  });

  it('answers 409 BENCH_STEP_REFUSED for a step that does not exist (#4371)', async () => {
    const { work, productId } = await seed();
    const http = harness.getHttp();
    const admin = await loginAsAdmin(http, harness.getDataSource());
    const packer = await loginAsPacker(http, harness.getDataSource());
    await http
      .put(`/v1/products/${productId}/packing-steps`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ steps: [{ text: 'Wrap in foil' }] })
      .expect(200);
    const lineId = (await parcel(work.id, packer)).lines[0].workLineId;

    const res = await http
      .post(`/v1/bench/work/${work.id}/lines/${lineId}/steps/5/tick`)
      .set('Authorization', `Bearer ${packer}`)
      .expect(409);

    expect(JSON.stringify(res.body)).toContain('BENCH_STEP_REFUSED');
  });

  it('lets a packer hold a parcel for a missing product, with no route to release it (#4364)', async () => {
    const { work } = await seed();
    const http = harness.getHttp();
    const packer = await loginAsPacker(http, harness.getDataSource());
    const opened = await parcel(work.id, packer);

    const res = await http
      .post(`/v1/bench/work/${work.id}/hold`)
      .set('Authorization', `Bearer ${packer}`)
      .send({ workLineId: opened.lines[0].workLineId, version: opened.version })
      .expect(201);

    expect((res.body as ParcelBody).holdReason).toBe('stock-shortfall');
    // A hold is the office's to release: no packer-reachable release route exists.
    await http
      .post(`/v1/bench/work/${work.id}/hold/release`)
      .set('Authorization', `Bearer ${packer}`)
      .expect(404);
  });

  it('holds the whole parcel through the ORDER hold, and releasing it makes the parcel packable again', async () => {
    const { work, orderId } = await seed();
    const http = harness.getHttp();
    const admin = await loginAsAdmin(http, harness.getDataSource());
    const packer = await loginAsPacker(http, harness.getDataSource());
    const opened = await parcel(work.id, packer);

    await http
      .post(`/v1/bench/work/${work.id}/hold`)
      .set('Authorization', `Bearer ${packer}`)
      .send({ workLineId: opened.lines[0].workLineId, version: opened.version })
      .expect(201);

    // The list, the parcel and the scan all read the order hold as a hold.
    const listed = await http.get('/v1/bench/work').set('Authorization', `Bearer ${packer}`).expect(200);
    const row = (listed.body as { works: Array<{ workId: string; state: string; holdReason: string | null }> }).works.find(
      (w) => w.workId === work.id
    );
    expect(row).toMatchObject({ state: 'held', holdReason: 'stock-shortfall' });
    const claimNext = await http.post('/v1/bench/work/claim-next').set('Authorization', `Bearer ${packer}`);
    expect((claimNext.body as { outcome?: string }).outcome).toBe('nothing-to-claim');
    const scan = await http
      .post(`/v1/bench/work/${work.id}/verifications`)
      .set('Authorization', `Bearer ${packer}`)
      .send({ workLineId: opened.lines[0].workLineId, gestureId: 'g-held-1' })
      .expect(201);
    expect(scan.body).toMatchObject({ outcome: 'refused', reason: 'not-packable' });

    const detail = await http.get(`/v1/orders/${orderId}`).set('Authorization', `Bearer ${admin}`).expect(200);
    const holdId = (detail.body as { activeHold: { id: string } }).activeHold.id;
    await http
      .post(`/v1/orders/${orderId}/holds/${holdId}/release`)
      .set('Authorization', `Bearer ${admin}`)
      .send({})
      .expect(200);

    expect((await parcel(work.id, packer)).holdReason).toBeNull();
    const after = await http.get('/v1/bench/work').set('Authorization', `Bearer ${packer}`).expect(200);
    expect(
      (after.body as { works: Array<{ workId: string; state: string }> }).works.find((w) => w.workId === work.id)?.state
    ).toBe('packable');
  });

  it('records an office note for a missing product without holding the parcel (#4365)', async () => {
    const { work } = await seed();
    const http = harness.getHttp();
    const packer = await loginAsPacker(http, harness.getDataSource());
    const opened = await parcel(work.id, packer);

    await http
      .post(`/v1/bench/work/${work.id}/office-notes`)
      .set('Authorization', `Bearer ${packer}`)
      .send({ kind: 'product-not-found', workLineId: opened.lines[0].workLineId })
      .expect(201);

    const after = await parcel(work.id, packer);
    expect(after.holdReason).toBeNull();
  });
});
