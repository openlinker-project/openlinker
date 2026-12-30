/**
 * Empik Refund Store Integration (#4284)
 *
 * The refund state the Mirakl executor and reader share, against real
 * Postgres: a refund key is claimed by exactly one call, a sent result is
 * kept, a release frees only a key still being sent, and the line refunds
 * OpenLinker created are found again.
 *
 * @module apps/api/test/integration/empik
 */
import { randomUUID } from 'crypto';
import type { DataSource } from 'typeorm';
import { MiraklRefundAttemptOrmEntity } from '@openlinker/integrations-mirakl/infrastructure/persistence/entities/mirakl-refund-attempt.orm-entity';
import { MiraklSentLineRefundOrmEntity } from '@openlinker/integrations-mirakl/infrastructure/persistence/entities/mirakl-sent-line-refund.orm-entity';
import { MiraklRefundStoreRepository } from '@openlinker/integrations-mirakl/infrastructure/persistence/repositories/mirakl-refund-store.repository';
import type { IntegrationTestHarness } from '../setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from '../setup';

describe('Empik Refund Store Integration (#4284)', () => {
  let harness: IntegrationTestHarness;
  let dataSource: DataSource;
  let store: MiraklRefundStoreRepository;
  let connectionId: string;

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
    store = new MiraklRefundStoreRepository(
      dataSource.getRepository(MiraklRefundAttemptOrmEntity),
      dataSource.getRepository(MiraklSentLineRefundOrmEntity)
    );
  });

  beforeEach(() => {
    connectionId = randomUUID();
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  it('R1: only one of two concurrent claims of a key wins', async () => {
    const claims = await Promise.all([
      store.claimAttempt(connectionId, 'key-1'),
      store.claimAttempt(connectionId, 'key-1'),
    ]);

    expect(claims.filter((claim) => claim.state === 'claimed')).toHaveLength(1);
    expect(claims.filter((claim) => claim.state === 'sending')).toHaveLength(1);
  });

  it('R2: a sent result is answered to a later claim and read', async () => {
    await store.claimAttempt(connectionId, 'key-2');
    await store.markAttemptSent(connectionId, 'key-2', 'OR-1');

    expect(await store.claimAttempt(connectionId, 'key-2')).toEqual({
      state: 'sent',
      providerRefundId: 'OR-1',
    });
    expect(await store.findAttempt(connectionId, 'key-2')).toEqual({
      state: 'sent',
      providerRefundId: 'OR-1',
    });
  });

  it('R3: a release frees a key being sent and keeps a sent one', async () => {
    await store.claimAttempt(connectionId, 'key-3');
    await store.releaseAttempt(connectionId, 'key-3');
    expect(await store.findAttempt(connectionId, 'key-3')).toBeNull();

    await store.claimAttempt(connectionId, 'key-4');
    await store.markAttemptSent(connectionId, 'key-4', null);
    await store.releaseAttempt(connectionId, 'key-4');
    expect(await store.findAttempt(connectionId, 'key-4')).toEqual({
      state: 'sent',
      providerRefundId: null,
    });
  });

  it('R4: a key is scoped to its connection', async () => {
    await store.claimAttempt(connectionId, 'key-5');

    expect(await store.claimAttempt(randomUUID(), 'key-5')).toEqual({ state: 'claimed' });
  });

  it('R5: sent line refunds are kept once and found again per connection', async () => {
    await store.recordSentLineRefunds(connectionId, ['LR-1', 'LR-2']);
    await store.recordSentLineRefunds(connectionId, ['LR-2', 'LR-3']);

    expect(
      [...(await store.findSentLineRefunds(connectionId, ['LR-1', 'LR-3', 'LR-9']))].sort()
    ).toEqual(['LR-1', 'LR-3']);
    expect((await store.findSentLineRefunds(randomUUID(), ['LR-1'])).size).toBe(0);
    expect(
      await dataSource.getRepository(MiraklSentLineRefundOrmEntity).count({ where: { connectionId } })
    ).toBe(3);
  });
});
