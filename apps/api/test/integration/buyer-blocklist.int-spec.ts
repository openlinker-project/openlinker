/**
 * Buyer Blocklist Integration Test (#3597)
 *
 * Real Postgres: the unique value, the lookups an incoming order is matched by,
 * the hits stored on a hold, and what the buyer-data retention run clears.
 *
 * @module apps/api/test/integration
 */
import {
  BUYER_BLOCKLIST_SERVICE_TOKEN,
  DuplicateBuyerBlocklistEntryError,
  type IBuyerBlocklistService,
} from '@openlinker/core/customers';
import { ConnectionOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import {
  BUYER_DATA_RETENTION_SERVICE_TOKEN,
  ORDER_HOLD_SERVICE_TOKEN,
  type IBuyerDataRetentionService,
  type IOrderHoldService,
} from '@openlinker/core/orders';
import {
  getTestHarness,
  type IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from './setup';

const ACTOR = { userId: 'user-1', username: 'anna' };
const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';
const EMAIL = { type: 'email', value: 'jan@example.com' } as const;

describe('Buyer blocklist (integration)', () => {
  let harness: IntegrationTestHarness;
  let blocklist: IBuyerBlocklistService;
  let holds: IOrderHoldService;

  beforeAll(async () => {
    harness = await getTestHarness();
    blocklist = harness.getApp().get(BUYER_BLOCKLIST_SERVICE_TOKEN, { strict: false });
    holds = harness.getApp().get(ORDER_HOLD_SERVICE_TOKEN, { strict: false });
  });
  afterEach(async () => resetTestHarness());
  afterAll(async () => teardownTestHarness());

  it('should store, list and remove an entry', async () => {
    const added = await blocklist.add(EMAIL, 'Unpaid parcels', ACTOR);

    expect(await blocklist.list()).toEqual([added]);
    expect(await blocklist.findByIds([added.id])).toEqual([added]);
    expect(added).toMatchObject({
      value: 'jan@example.com',
      reason: 'Unpaid parcels',
      addedByUsername: 'anna',
    });
    expect(added.createdAt).toBeInstanceOf(Date);

    await blocklist.remove(added.id);
    expect(await blocklist.list()).toEqual([]);
  });

  it('should refuse the same value twice and say when it was added', async () => {
    const first = await blocklist.add(EMAIL, null, ACTOR);

    const error = await blocklist
      .add({ type: 'email', value: 'JAN@example.com' }, null, ACTOR)
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(DuplicateBuyerBlocklistEntryError);
    expect((error as DuplicateBuyerBlocklistEntryError).existingAddedAt).toEqual(first.createdAt);
    expect(await blocklist.list()).toHaveLength(1);
  });

  it('should match an order by the types in use only', async () => {
    const candidate = {
      connectionId: CONNECTION_ID,
      email: 'jan@example.com',
      phones: ['+48 600 100 222'],
    };
    expect(await blocklist.match(candidate)).toEqual([]);

    const email = await blocklist.add(EMAIL, null, ACTOR);
    await blocklist.add({ type: 'email', value: 'other@example.com' }, null, ACTOR);
    expect((await blocklist.match(candidate)).map((hit) => hit.entryId)).toEqual([email.id]);

    await blocklist.add({ type: 'phone', value: '600100222' }, null, ACTOR);
    expect((await blocklist.match(candidate)).map((hit) => hit.type).sort()).toEqual([
      'email',
      'phone',
    ]);
  });

  describe('hits on a hold', () => {
    it('should read back the hits a hold was placed with, without the reason', async () => {
      await blocklist.add(EMAIL, 'Jan K., Polna 4', ACTOR);
      const hits = await blocklist.match({ connectionId: CONNECTION_ID, email: EMAIL.value });

      await holds.place({
        internalOrderId: 'ol_order_1',
        reason: 'fraud-review',
        placedBy: { kind: 'service', service: 'buyer-blocklist' },
        blocklistHits: hits,
      });

      expect((await holds.getOpenHold('ol_order_1'))?.blocklistHits).toEqual(hits);
      const [row] = (await harness
        .getDataSource()
        .query<{ hits: string }[]>(`SELECT "blocklistHits"::text AS hits FROM order_holds`));
      expect(row.hits).not.toContain('Polna');
      expect(row.hits).not.toContain(EMAIL.value);
    });

    it('should add hits to the open hold only and report when none is open', async () => {
      await blocklist.add(EMAIL, null, ACTOR);
      const hits = await blocklist.match({ connectionId: CONNECTION_ID, email: EMAIL.value });
      const user = { kind: 'user', userId: 'user-1' } as const;
      const place = (): ReturnType<IOrderHoldService['place']> =>
        holds.place({ internalOrderId: 'ol_order_1', reason: 'operator', placedBy: user });

      const { hold: released } = await place();
      await holds.release({ holdId: released.id, releasedBy: user });
      expect(await holds.attachBlocklistHits('ol_order_1', hits)).toBe(false);

      const { hold: open } = await place();
      expect(await holds.attachBlocklistHits('ol_order_1', hits)).toBe(true);

      const stored = await holds.listHolds('ol_order_1');
      expect(stored.find((hold) => hold.id === open.id)?.needsFraudReview).toBe(true);
      expect(stored.find((hold) => hold.id === released.id)?.needsFraudReview).toBe(false);
    });
  });

  it('should keep only the hash of an entry older than the shortest erase period', async () => {
    const connections = harness.getDataSource().getRepository(ConnectionOrmEntity);
    for (const eraseAfterDays of [365, 90]) {
      await connections.save(
        connections.create({
          platformType: 'prestashop',
          name: `Shop ${eraseAfterDays}`,
          status: 'active',
          config: { buyerDataRetention: { enabled: true, eraseAfterDays } },
          credentialsRef: '',
          enabledCapabilities: ['OrderSource'],
        })
      );
    }
    const old = await blocklist.add(EMAIL, 'Jan K., Polna 4', ACTOR);
    const recent = await blocklist.add({ type: 'phone', value: '600100222' }, 'Fake number', ACTOR);
    await harness
      .getDataSource()
      .query(
        `UPDATE buyer_blocklist_entries SET "createdAt" = now() - interval '100 days' WHERE id = $1`,
        [old.id]
      );

    await harness
      .getApp()
      .get<IBuyerDataRetentionService>(BUYER_DATA_RETENTION_SERVICE_TOKEN, { strict: false })
      .runOnce();

    const [cleared] = await blocklist.findByIds([old.id]);
    expect(cleared).toMatchObject({ value: null, reason: null, valueHash: old.valueHash });
    expect(await blocklist.findByIds([recent.id])).toEqual([recent]);
    expect(
      await blocklist.match({ connectionId: CONNECTION_ID, email: EMAIL.value })
    ).toHaveLength(1);
  });
});
