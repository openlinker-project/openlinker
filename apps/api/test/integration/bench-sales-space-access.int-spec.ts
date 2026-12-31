/**
 * A packer given only some sales spaces (#4667)
 *
 * The rule is worth nothing with one hole in it, so the routes are not listed
 * here by hand: every bench route that names a parcel is read off the
 * controllers and called as a packer who was not given its sales space.
 *
 * @module apps/api/test/integration
 */
import { RequestMethod, type Type } from '@nestjs/common';
import {
  FULFILLMENT_WORK_REPOSITORY_TOKEN,
  type CreateFulfillmentWorkInput,
  type FulfillmentWork,
} from '@openlinker/core/fulfillment';
import { OMS_PLATFORM_TYPE } from '@openlinker/oms';
import { BenchDocumentsController } from '../../src/bench/http/bench-documents.controller';
import { BenchLabelController } from '../../src/bench/http/bench-label.controller';
import { BenchParcelController } from '../../src/bench/http/bench-parcel.controller';
import { BenchWorkController } from '../../src/bench/http/bench-work.controller';
import { createTestConnection } from './helpers/test-connection.helper';
import { loginAsAdmin, loginAsPacker } from './helpers/test-auth.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

interface WorkFactoryView {
  create(input: CreateFulfillmentWorkInput): Promise<FulfillmentWork>;
}
type Verb = 'get' | 'post' | 'patch' | 'put' | 'delete';

const parcelRoutes = (
  [
    BenchWorkController,
    BenchParcelController,
    BenchDocumentsController,
    BenchLabelController,
  ] as Type[]
).flatMap((controller) => {
  const base = Reflect.getMetadata('path', controller) as string;
  const handlers = controller.prototype as Record<string, object>;
  return Object.getOwnPropertyNames(handlers).flatMap((name): [Verb, string][] => {
    const path = Reflect.getMetadata('path', handlers[name]) as string | undefined;
    if (path === undefined || !path.includes(':workId')) return [];
    const verb = RequestMethod[Reflect.getMetadata('method', handlers[name]) as number];
    return [[verb.toLowerCase() as Verb, `/v1/${base}/${path}`]];
  });
});

interface Answer {
  works: { workId: string; id: string; channel: { salesSpace: unknown } }[];
  parcels: { workId: string }[];
  parcel: { workId: string };
  total: number;
  toPackAllBenches: number;
  outcome: string;
  kind: string;
  code: string;
}
const bodyOf = (response: { body: unknown }): Answer => response.body as Answer;

describe('Bench access by sales space (#4667)', () => {
  let harness: IntegrationTestHarness;
  let packer: string;
  let admin: string;
  let packerId: string;
  let mine: { space: string; workId: string; orderNumber: string };
  let other: { space: string; workId: string; orderNumber: string };

  const call = (verb: Verb, path: string, token = packer) =>
    harness.getHttp()[verb](path).set('Authorization', `Bearer ${token}`);
  const give = (salesSpaceIds: string[] | null) =>
    call('patch', `/v1/users/${packerId}/pack-sales-spaces`, admin)
      .send({ salesSpaceIds })
      .expect(204);
  const seen = async (): Promise<string[]> =>
    bodyOf(await call('get', '/v1/bench/work').expect(200))
      .works.map(({ workId }) => workId)
      .sort();
  const assignedTo = async (workId: string): Promise<string | null> =>
    (
      await harness
        .getDataSource()
        .query<
          { id: string | null }[]
        >(`SELECT "assignedToUserId" AS id FROM "fulfillment_works" WHERE "id" = $1`, [workId])
    )[0].id;

  beforeAll(async () => {
    harness = await getTestHarness();
  });
  afterEach(resetTestHarness);
  afterAll(teardownTestHarness);

  beforeEach(async () => {
    const db = harness.getDataSource();
    const oms = await createTestConnection(db, {
      platformType: OMS_PLATFORM_TYPE,
      name: 'Packing',
      status: 'active',
      adapterKey: null as unknown as undefined,
      credentialsRef: '',
      enabledCapabilities: ['FulfillmentExecutor'],
      config: { sourcingAuthority: { enabled: true, isPrimary: true } },
    });
    const works = harness.getApp().get<WorkFactoryView>(FULFILLMENT_WORK_REPOSITORY_TOKEN);
    const seed = async (name: string): Promise<typeof mine> => {
      const [{ id: space }] = await db.query<{ id: string }[]>(
        `INSERT INTO "sales_spaces" ("name", "nameKey", "color") VALUES ($1::text, $1::text, '#123456') RETURNING "id"`,
        [name]
      );
      const shop = await createTestConnection(db, {
        platformType: 'prestashop',
        name: `Shop ${name}`,
        status: 'active',
      });
      await db.query(`UPDATE "connections" SET "salesSpaceId" = $1 WHERE "id" = $2`, [
        space,
        shop.id,
      ]);
      const orderId = `ol_order_${name}`;
      await db.query(
        `INSERT INTO "order_records" ("internalOrderId", "sourceConnectionId", "sourceEventId", "orderSnapshot", "syncStatus", "searchText")
         VALUES ($1::text, $2, $1::text, $3, '[]', lower($4))`,
        [orderId, shop.id, JSON.stringify({ orderNumber: `NR-${name}`, items: [] }), `NR-${name}`]
      );
      const work = await works.create({
        orderId,
        locationId: null,
        deliveryMethod: null,
        assignedConnectionId: oms.id,
        lines: [{ orderLineId: 'l-1', productVariantId: 'ol_variant_1', totalQuantity: 2 }],
      });
      await db.query(
        `UPDATE "fulfillment_works" SET "requestStatus" = 'accepted' WHERE "id" = $1`,
        [work.id]
      );
      return { space, workId: work.id, orderNumber: `NR-${name}` };
    };
    mine = await seed('mine');
    other = await seed('other');
    admin = await loginAsAdmin(harness.getHttp(), db);
    packer = await loginAsPacker(harness.getHttp(), db);
    packerId = ((await call('get', '/v1/auth/me').expect(200)).body as { id: string }).id;
  });

  it('should give a packer everything until an admin chooses', async () => {
    expect(await seen()).toEqual([mine.workId, other.workId].sort());
    await call('get', `/v1/bench/work/${other.workId}/parcel`).expect(200);
  });

  it('should tell a packer nothing about where a parcel comes from', async () => {
    for (const path of ['', `/${mine.workId}/parcel`, `/${mine.workId}/documents`]) {
      const read = (token: string) => call('get', `/v1/bench/work${path}`, token).expect(200);
      const [toPacker, toAdmin] = [await read(packer), await read(admin)].map(({ text }) => text);
      expect(toPacker).not.toMatch(/Shop mine|prestashop/);
      if (!path.endsWith('documents')) expect(toAdmin).toContain('Shop mine');
    }
  });

  it('should tell everybody else the sales space of a parcel', async () => {
    const { works } = bodyOf(await call('get', '/v1/bench/work', admin).expect(200));
    expect(works.find(({ workId }) => workId === mine.workId)?.channel.salesSpace).toEqual({
      id: mine.space,
      name: 'mine',
      color: '#123456',
    });
  });

  it('should leave the other sales space out of the list, its total, the counts and the next parcel', async () => {
    await give([mine.space]);

    const body = bodyOf(await call('get', '/v1/bench/work').expect(200));
    expect(body.works.map(({ workId }) => workId)).toEqual([mine.workId]);
    expect(body.total).toBe(1);
    expect(bodyOf(await call('get', '/v1/bench/metrics').expect(200)).toPackAllBenches).toBe(1);

    const next = bodyOf(await call('post', '/v1/bench/work/claim-next').expect(201));
    expect(next.parcel.workId).toBe(mine.workId);
    expect(bodyOf(await call('post', '/v1/bench/work/claim-next').expect(201)).outcome).toBe(
      'nothing-to-claim'
    );
  });

  it('should take the next parcel from the sales space the list is narrowed to', async () => {
    await call('post', '/v1/bench/work/claim-next', admin).send({ salesSpaceId: 'x' }).expect(400);
    const next = bodyOf(
      await call('post', '/v1/bench/work/claim-next', admin)
        .send({ salesSpaceId: other.space })
        .expect(201)
    );
    expect(next.parcel.workId).toBe(other.workId);
    const body = bodyOf(
      await call('get', `/v1/bench/work?salesSpaceId=${mine.space}`, admin).expect(200)
    );
    expect(body.works.map(({ workId }) => workId)).toEqual([mine.workId]);
  });

  it('should leave the other sales space out of what was packed today and of boxes without a label', async () => {
    await harness
      .getDataSource()
      .query(`UPDATE "fulfillment_works" SET "parcelClosedAt" = NOW(), "packedByService" = 'test'`);
    await give([mine.space]);

    const packed = bodyOf(await call('get', '/v1/bench/work/packed-today').expect(200));
    expect(packed.works.map(({ workId }) => workId)).toEqual([mine.workId]);
    const unlabelled = bodyOf(await call('get', '/v1/bench/unlabelled-parcels').expect(200));
    expect(unlabelled.parcels.map(({ workId }) => workId)).toEqual([mine.workId]);
  });

  it('should close every route that names a parcel of the other sales space', async () => {
    expect(parcelRoutes.length).toBeGreaterThan(20);
    await give([mine.space]);

    const answers = [];
    for (const [verb, route] of parcelRoutes) {
      const path = route.replace(':workId', other.workId).replace(/:\w+/g, '0');
      const answer = await call(verb, path);
      answers.push([verb, route, answer.status, bodyOf(answer).code]);
    }
    expect(answers).toEqual(
      parcelRoutes.map(([verb, route]) => [verb, route, 403, 'BENCH_PARCEL_OTHER_SALES_SPACE'])
    );
    await call('get', `/v1/bench/work/${mine.workId}/parcel`).expect(200);
  });

  it('should say that a scanned order is from another sales space', async () => {
    await give([mine.space]);
    const kind = async (code: string): Promise<string> =>
      bodyOf(await call('get', `/v1/bench/scan/classify?code=${code}`).expect(200)).kind;

    expect(await kind(other.orderNumber)).toBe('other-sales-space');
    expect(await kind(mine.orderNumber)).toBe('unknown');
  });

  it('should hand back an unstarted parcel when access is taken away, and let a started one be finished', async () => {
    await call('post', `/v1/bench/work/${other.workId}/claim`).expect(201);
    await give([mine.space]);
    expect(await assignedTo(other.workId)).toBeNull();

    await give(null);
    await call('post', `/v1/bench/work/${other.workId}/claim`).expect(201);
    await harness.getDataSource().query(
      `INSERT INTO "fulfillment_work_verifications" ("fulfillmentWorkId", "workLineId", "gestureId", "verifiedByUserId")
       SELECT "fulfillmentWorkId", "id", gen_random_uuid(), $2 FROM "fulfillment_work_lines" WHERE "fulfillmentWorkId" = $1`,
      [other.workId, packerId]
    );
    await give([mine.space]);
    expect(await assignedTo(other.workId)).toBe(packerId);
    expect(await seen()).toEqual([mine.workId, other.workId].sort());
    await call('get', `/v1/bench/work/${other.workId}/parcel`).expect(200);
  });

  it('should refuse to assign a parcel to a packer who may not open it', async () => {
    await give([mine.space]);
    const assign = (workId: string) =>
      call('patch', `/v1/fulfillment/works/${workId}/assignment`, admin).send({
        assignedToUserId: packerId,
      });

    expect(bodyOf(await assign(other.workId).expect(409)).code).toBe(
      'FULFILLMENT_PACKER_OTHER_SALES_SPACE'
    );
    await assign(mine.workId).expect(200);
  });

  it('should filter the fulfilment list by sales space', async () => {
    const body = bodyOf(
      await call('get', `/v1/fulfillment/works?salesSpaceId=${other.space}`, admin).expect(200)
    );
    expect(body.works.map(({ id }) => id)).toEqual([other.workId]);
  });

  it('should give less, not everything, when the sales space of a packer is deleted', async () => {
    await call('post', '/v1/sales-spaces', admin).send({ name: 'third' }).expect(201);
    await give([mine.space]);
    const db = harness.getDataSource();
    await db.query(`UPDATE "connections" SET "salesSpaceId" = $1 WHERE "salesSpaceId" = $2`, [
      other.space,
      mine.space,
    ]);
    await call('delete', `/v1/sales-spaces/${mine.space}`, admin);

    expect(await seen()).toEqual([]);
  });

  it('should take an unknown sales space or an empty choice for a mistake', async () => {
    const send = (salesSpaceIds: unknown) =>
      call('patch', `/v1/users/${packerId}/pack-sales-spaces`, admin).send({ salesSpaceIds });

    await send(['11111111-1111-4111-8111-111111111111']).expect(404);
    await send([]).expect(400);
    await send(undefined).expect(400);
    await call('patch', `/v1/users/${packerId}/pack-sales-spaces`)
      .send({ salesSpaceIds: null })
      .expect(403);
  });
});
