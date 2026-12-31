/**
 * Order Health Summary Integration Test (#929)
 *
 * Exercises the real `OrderRecordRepository.countByHealth` and the `health`
 * filter on `findMany` against Testcontainers Postgres — the only reliable
 * cover for the JSONB `@>` containment + `CASE`/`FILTER` SQL that derives the
 * health buckets. Asserts the canonical precedence (notably failed+synced →
 * needs_attention and awaiting_mapping over a failed sync), the partition
 * invariant (buckets sum to total), and the source-scope filter.
 *
 * #4025 adds the orders-list filter counts: each new count equals the row
 * total of its matching LIST filter, the three `attention` totals are unions
 * (an order matching two members counts once), `bySource` ignores the source
 * scope itself, and `sort=placedAt` puts NULL placement dates last both ways.
 *
 * @module apps/api/test/integration
 */
import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import { createTestOrderRecord } from './fixtures/order.fixtures';
import { createTestConnection } from './helpers/test-connection.helper';
import type { OrderRecordRepositoryPort } from '@openlinker/core/orders';
import { ORDER_RECORD_REPOSITORY_TOKEN } from '@openlinker/core/orders';

const SOURCE_A = '11111111-1111-4111-8111-111111111111';
const SOURCE_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEST = '22222222-2222-4222-8222-222222222222';
const DEST2 = '33333333-3333-4333-8333-333333333333';

describe('Order health summary (integration)', () => {
  let harness: IntegrationTestHarness;
  let repository: OrderRecordRepositoryPort;

  beforeAll(async () => {
    harness = await getTestHarness();
    repository = harness.getApp().get<OrderRecordRepositoryPort>(ORDER_RECORD_REPOSITORY_TOKEN);
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  /** Seed the seven canonical SOURCE_A records covering every bucket + precedence. */
  async function seedCanonicalSet(): Promise<void> {
    const ds = harness.getDataSource();
    // awaiting_mapping — wins even with a failed sync (precedence rule 1).
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'awaiting_mapping',
      syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
    });
    // needs_attention — ready + failed (×2).
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'ready',
      syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
    });
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'ready',
      syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
    });
    // needs_attention — failed wins over synced (precedence rule 2 over 3).
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'ready',
      syncStatus: [
        { destinationConnectionId: DEST, status: 'synced' },
        { destinationConnectionId: DEST2, status: 'failed', error: 'x' },
      ],
    });
    // synced — ready, no failed, a destination synced.
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'ready',
      syncStatus: [{ destinationConnectionId: DEST, status: 'synced' }],
    });
    // awaiting_dispatch — empty syncStatus.
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'ready',
      syncStatus: [],
    });
    // awaiting_dispatch — only pending.
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'ready',
      syncStatus: [{ destinationConnectionId: DEST, status: 'pending' }],
    });
  }

  it('partitions records into health buckets that sum to the total', async () => {
    await seedCanonicalSet();

    const summary = await repository.countByHealth({});

    expect(summary.awaitingMapping).toBe(1);
    expect(summary.needsAttention).toBe(3); // 2 failed + 1 failed-beats-synced
    expect(summary.synced).toBe(1);
    expect(summary.awaitingDispatch).toBe(2); // empty + pending
    expect(summary.total).toBe(7);
    expect(
      summary.awaitingMapping +
        summary.needsAttention +
        summary.synced +
        summary.awaitingDispatch,
    ).toBe(summary.total);
  });

  it('gives source_deleted the highest precedence — over awaiting_mapping, over failed (#1689)', async () => {
    await seedCanonicalSet(); // 7 records under SOURCE_A, none source_deleted
    const ds = harness.getDataSource();
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'source_deleted',
      syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
    });

    const summary = await repository.countByHealth({ sourceConnectionId: SOURCE_A });

    expect(summary.sourceDeleted).toBe(1);
    // The 7 canonical records are unaffected — source_deleted precedence
    // pulls only the newly-seeded record out of needs_attention, not any of
    // the pre-existing failed rows.
    expect(summary.awaitingMapping).toBe(1);
    expect(summary.needsAttention).toBe(3);
    expect(summary.synced).toBe(1);
    expect(summary.awaitingDispatch).toBe(2);
    expect(summary.total).toBe(8);
    expect(
      summary.sourceDeleted +
        summary.awaitingMapping +
        summary.needsAttention +
        summary.synced +
        summary.awaitingDispatch,
    ).toBe(summary.total);
  });

  it('scopes the counts to a single source connection', async () => {
    await seedCanonicalSet(); // 7 under SOURCE_A
    await createTestOrderRecord(harness.getDataSource(), {
      sourceConnectionId: SOURCE_B,
      recordStatus: 'ready',
      syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
    });

    const all = await repository.countByHealth({});
    expect(all.total).toBe(8);
    expect(all.needsAttention).toBe(4);

    const scoped = await repository.countByHealth({ sourceConnectionId: SOURCE_A });
    expect(scoped.total).toBe(7);
    expect(scoped.needsAttention).toBe(3);
  });

  it('scopes the list and the counts to the accounts of one sales space (#4667)', async () => {
    const db = harness.getDataSource();
    const [{ id: salesSpaceId }] = await db.query<{ id: string }[]>(
      `INSERT INTO "sales_spaces" ("name", "nameKey") VALUES ('A', 'a') RETURNING "id"`
    );
    const mine = await createTestConnection(db, { platformType: 'allegro', status: 'archived' });
    await db.query(`UPDATE "connections" SET "salesSpaceId" = $1 WHERE "id" = $2`, [salesSpaceId, mine.id]);
    await createTestOrderRecord(db, { sourceConnectionId: mine.id, recordStatus: 'ready' });
    await createTestOrderRecord(db, { sourceConnectionId: SOURCE_B, recordStatus: 'ready' });

    const page = await repository.findMany({ salesSpaceId }, { limit: 10, offset: 0 });
    expect(page.items.map((order) => order.sourceConnectionId)).toEqual([mine.id]);
    expect((await repository.countByHealth({ salesSpaceId })).total).toBe(1);
    expect(await repository.countMany({ salesSpaceId: SOURCE_A })).toBe(0);
  });

  it('treats an unknown recordStatus as the residual awaiting_dispatch bucket (structural partition)', async () => {
    const ds = harness.getDataSource();
    // A hypothetical future recordStatus the bucket SQL doesn't name. The
    // residual `NOT awaiting_mapping` gating must still place it (and keep the
    // partition summing to total) — guards against #929's catch-all regressing.
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'archived',
      syncStatus: [],
    });
    await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'archived',
      syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
    });

    const summary = await repository.countByHealth({});

    expect(summary.total).toBe(2);
    expect(summary.awaitingDispatch).toBe(1); // archived + empty → residual
    expect(summary.needsAttention).toBe(1); // archived + failed → not-mapping AND failed
    expect(
      summary.awaitingMapping +
        summary.needsAttention +
        summary.synced +
        summary.awaitingDispatch,
    ).toBe(summary.total);
  });

  it('findMany filters to a single health bucket', async () => {
    await seedCanonicalSet();

    const needsAttention = await repository.findMany(
      { health: 'needs_attention' },
      { limit: 50, offset: 0 },
    );
    expect(needsAttention.total).toBe(3);

    const awaitingDispatch = await repository.findMany(
      { health: 'awaiting_dispatch' },
      { limit: 50, offset: 0 },
    );
    expect(awaitingDispatch.total).toBe(2);

    const awaitingMapping = await repository.findMany(
      { health: 'awaiting_mapping' },
      { limit: 50, offset: 0 },
    );
    expect(awaitingMapping.total).toBe(1);
    expect(awaitingMapping.items[0].recordStatus).toBe('awaiting_mapping');
  });

  it('findMany filters to source_deleted, distinct from awaiting_mapping (#1689)', async () => {
    await seedCanonicalSet();
    await createTestOrderRecord(harness.getDataSource(), {
      sourceConnectionId: SOURCE_A,
      recordStatus: 'source_deleted',
      syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
      mappingFailureReason: 'variant ol_variant_x deleted at the master',
    });

    const sourceDeleted = await repository.findMany(
      { health: 'source_deleted' },
      { limit: 50, offset: 0 },
    );
    expect(sourceDeleted.total).toBe(1);
    expect(sourceDeleted.items[0].recordStatus).toBe('source_deleted');
    expect(sourceDeleted.items[0].mappingFailureReason).toBe(
      'variant ol_variant_x deleted at the master',
    );

    const awaitingMapping = await repository.findMany(
      { health: 'awaiting_mapping' },
      { limit: 50, offset: 0 },
    );
    expect(awaitingMapping.total).toBe(1);
  });

  describe('sales-document block count + filter (#2100)', () => {
    it('counts blocked orders ORTHOGONALLY — the five health buckets still sum to the total', async () => {
      await seedCanonicalSet(); // 7 records, one of them `synced`
      const ds = harness.getDataSource();
      // Block the SYNCED order. This is the whole point of the orthogonality: an
      // order can be perfectly synced AND carry an invoicing block, so a sixth
      // health bucket would have had to either double-count it or steal it from
      // `synced` and hide its real sync state.
      const synced = await repository.findMany({ health: 'synced' }, { limit: 1, offset: 0 });
      await ds.query(
        `UPDATE "order_records" SET "salesDocumentBlockReason" = $1, "salesDocumentUnresolvedReason" = $2 WHERE "internalOrderId" = $3`,
        [
          'unresolved-routing',
          'ambiguous-connection-no-primary',
          synced.items[0].internalOrderId,
        ],
      );

      const summary = await repository.countByHealth({});

      expect(summary.salesDocumentBlocked).toBe(1);
      // Still counted as `synced` — not moved, not duplicated.
      expect(summary.synced).toBe(1);
      expect(summary.total).toBe(7);
      expect(
        summary.sourceDeleted +
          summary.awaitingMapping +
          summary.needsAttention +
          summary.synced +
          summary.awaitingDispatch,
      ).toBe(summary.total);
    });

    it('findMany composes the block filter with a health filter', async () => {
      await seedCanonicalSet();
      const ds = harness.getDataSource();
      const synced = await repository.findMany({ health: 'synced' }, { limit: 1, offset: 0 });
      await ds.query(
        `UPDATE "order_records" SET "salesDocumentBlockReason" = $1 WHERE "internalOrderId" = $2`,
        // An attention-worthy reason: `trigger-model-manual` and
        // `trigger-model-batched` are deliberately excluded from both the count
        // and this filter (#3583).
        ['unresolved-routing', synced.items[0].internalOrderId],
      );

      const blocked = await repository.findMany(
        { salesDocumentBlocked: true },
        { limit: 50, offset: 0 },
      );
      expect(blocked.total).toBe(1);
      expect(blocked.items[0].salesDocumentBlockReason).toBe('unresolved-routing');

      // The two axes AND together — "synced AND invoicing blocked" is the shape an
      // operator actually asks for.
      const syncedAndBlocked = await repository.findMany(
        { health: 'synced', salesDocumentBlocked: true },
        { limit: 50, offset: 0 },
      );
      expect(syncedAndBlocked.total).toBe(1);

      // The negation must be NULL-SAFE. `NULL IN (…)` is NULL, so a bare
      // `NOT (col IN (…))` drops every unblocked row and this returns 0 — the
      // predicate coalesces for exactly this reason (#2100 review round 2).
      const notBlocked = await repository.findMany(
        { salesDocumentBlocked: false },
        { limit: 50, offset: 0 },
      );
      expect(notBlocked.total).toBe(6);
      expect(notBlocked.items.every((o) => o.salesDocumentBlockReason === null)).toBe(true);
    });

    it('neither counts nor surfaces an unrecognised stored reason', async () => {
      const ds = harness.getDataSource();
      const seeded = await createTestOrderRecord(ds, {
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        syncStatus: [],
      });
      // The column is a plain varchar with no check constraint, so a value from a
      // newer release (or a hand edit) can land here.
      await ds.query(
        `UPDATE "order_records" SET "salesDocumentBlockReason" = $1 WHERE "internalOrderId" = $2`,
        ['some-future-reason', seeded.internalOrderId],
      );

      const found = await repository.findById(seeded.internalOrderId);
      expect(found?.salesDocumentBlockReason).toBeNull();

      // And it is NOT counted (#2100 review): the predicate is an IN-list of known
      // attention-worthy reasons, not `IS NOT NULL`. Counting a row that then
      // renders no badge, no panel alert and no timeline entry gave the operator a
      // number with no reachable explanation.
      const summary = await repository.countByHealth({});
      expect(summary.salesDocumentBlocked).toBe(0);
      const blocked = await repository.findMany(
        { salesDocumentBlocked: true },
        { limit: 50, offset: 0 },
      );
      expect(blocked.total).toBe(0);
    });

    it('does not aggregate trigger-model-manual — a deliberate setting is not an alarm', async () => {
      const ds = harness.getDataSource();
      const seeded = await createTestOrderRecord(ds, {
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        syncStatus: [],
      });
      await repository.updateSalesDocumentBlock(
        seeded.internalOrderId,
        { reason: 'trigger-model-manual' },
        { action: 'set', matchedRuleId: null },
      );

      // The reason IS persisted (ADR-041 lists it) and the per-order badge renders
      // it — but `manual` is `parseTriggerModel`'s default, so counting it would
      // report every order on a manual install as blocked.
      const found = await repository.findById(seeded.internalOrderId);
      expect(found?.salesDocumentBlockReason).toBe('trigger-model-manual');

      const summary = await repository.countByHealth({});
      expect(summary.salesDocumentBlocked).toBe(0);

      // A manual-only order is NOT attention-worthy, so `false` must include it —
      // the filter's two directions have to partition the set between them.
      const notBlocked = await repository.findMany(
        { salesDocumentBlocked: false },
        { limit: 50, offset: 0 },
      );
      expect(notBlocked.items.map((o) => o.internalOrderId)).toContain(seeded.internalOrderId);
    });

    it('updateSalesDocumentBlock is a no-op when nothing changed, and still last-write-wins', async () => {
      const ds = harness.getDataSource();
      const seeded = await createTestOrderRecord(ds, {
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        syncStatus: [],
      });
      await repository.updateSalesDocumentBlock(
        seeded.internalOrderId,
        { reason: 'trigger-model-batched' },
        { action: 'set', matchedRuleId: null },
      );
      const first = await repository.findById(seeded.internalOrderId);
      const firstTouched = first!.updatedAt.getTime();

      // Re-writing the SAME outcome must not touch the row: the gate is
      // level-evaluated, so this is the common case on every re-poll, and
      // `updatedAt` is a live filter axis (`FulfillmentStatusSyncService`).
      await repository.updateSalesDocumentBlock(
        seeded.internalOrderId,
        { reason: 'trigger-model-batched' },
        { action: 'set', matchedRuleId: null },
      );
      const second = await repository.findById(seeded.internalOrderId);
      expect(second!.updatedAt.getTime()).toBe(firstTouched);

      // A genuinely different answer still wins.
      await repository.updateSalesDocumentBlock(seeded.internalOrderId, null, {
        action: 'set',
        matchedRuleId: null,
      });
      const third = await repository.findById(seeded.internalOrderId);
      expect(third!.salesDocumentBlockReason).toBeNull();
      expect(third!.updatedAt.getTime()).toBeGreaterThanOrEqual(firstTouched);
    });

    it('updateSalesDocumentBlock persists the block params, and the same params are a no-op (#3866)', async () => {
      const ds = harness.getDataSource();
      const seeded = await createTestOrderRecord(ds, {
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        syncStatus: [],
      });
      const block = {
        reason: 'unresolved-routing' as const,
        unresolvedReason: 'ambiguous-connection-no-primary' as const,
        detail: '2 invoicing connections, none marked primary',
        params: { eligibleCount: 2, primaryCount: 0, poolKind: 'invoice' as const },
      };
      await repository.updateSalesDocumentBlock(seeded.internalOrderId, block, {
        action: 'set',
        matchedRuleId: null,
      });
      const first = await repository.findById(seeded.internalOrderId);
      expect(first?.salesDocumentBlockParams).toEqual(block.params);

      await repository.updateSalesDocumentBlock(seeded.internalOrderId, block, {
        action: 'set',
        matchedRuleId: null,
      });
      const second = await repository.findById(seeded.internalOrderId);
      expect(second!.updatedAt.getTime()).toBe(first!.updatedAt.getTime());

      await repository.updateSalesDocumentBlock(seeded.internalOrderId, null, {
        action: 'set',
        matchedRuleId: null,
      });
      const cleared = await repository.findById(seeded.internalOrderId);
      expect(cleared?.salesDocumentBlockParams).toBeNull();
    });

    it('updateSalesDocumentBlock sets and clears without touching other columns', async () => {
      const ds = harness.getDataSource();
      const seeded = await createTestOrderRecord(ds, {
        sourceConnectionId: SOURCE_A,
        recordStatus: 'awaiting_mapping',
        mappingFailureReason: 'unresolved item ref',
        syncStatus: [{ destinationConnectionId: DEST, status: 'failed', error: 'x' }],
      });

      await repository.updateSalesDocumentBlock(
        seeded.internalOrderId,
        {
          reason: 'unresolved-routing',
          unresolvedReason: 'ambiguous-connection-no-primary',
          detail: '2 invoicing connections, none marked primary',
        },
        { action: 'set', matchedRuleId: null },
      );

      let found = await repository.findById(seeded.internalOrderId);
      expect(found?.salesDocumentBlockReason).toBe('unresolved-routing');
      expect(found?.salesDocumentUnresolvedReason).toBe('ambiguous-connection-no-primary');
      expect(found?.salesDocumentBlockDetail).toBe(
        '2 invoicing connections, none marked primary',
      );
      // Narrow absolute-set: the unrelated columns on the same row are untouched.
      expect(found?.recordStatus).toBe('awaiting_mapping');
      expect(found?.mappingFailureReason).toBe('unresolved item ref');

      // `null` clears all three — the level-triggered clear, and the ordinary path.
      await repository.updateSalesDocumentBlock(seeded.internalOrderId, null, {
        action: 'set',
        matchedRuleId: null,
      });

      found = await repository.findById(seeded.internalOrderId);
      expect(found?.salesDocumentBlockReason).toBeNull();
      expect(found?.salesDocumentUnresolvedReason).toBeNull();
      expect(found?.salesDocumentBlockDetail).toBeNull();
      expect(found?.recordStatus).toBe('awaiting_mapping');
    });

    it('preserve leaves the matched rule alone while the block clears (#3186 review)', async () => {
      const ds = harness.getDataSource();
      const seeded = await createTestOrderRecord(ds, {
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        syncStatus: [],
      });
      await repository.updateSalesDocumentBlock(
        seeded.internalOrderId,
        { reason: 'trigger-model-manual' },
        { action: 'set', matchedRuleId: 'rule-1' },
      );

      // This is the manual-issue clear path: the operator issued by hand, so the
      // block goes, but nothing on that path re-decided which rule chose the
      // document kind. Writing `null` there would drop "Why this kind?" off the
      // panel until an unrelated transition put it back.
      await repository.updateSalesDocumentBlock(seeded.internalOrderId, null, {
        action: 'preserve',
      });

      const found = await repository.findById(seeded.internalOrderId);
      expect(found?.salesDocumentBlockReason).toBeNull();
      expect(found?.salesDocumentMatchedRuleId).toBe('rule-1');
    });

    it('upsert does NOT clear a block written by updateSalesDocumentBlock', async () => {
      const ds = harness.getDataSource();
      const seeded = await createTestOrderRecord(ds, {
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        syncStatus: [],
      });
      await repository.updateSalesDocumentBlock(
        seeded.internalOrderId,
        { reason: 'trigger-model-manual' },
        { action: 'set', matchedRuleId: null },
      );

      const record = await repository.findById(seeded.internalOrderId);
      expect(record).not.toBeNull();
      // A re-ingestion re-persists the whole record. Because `toOrm` deliberately
      // omits these columns (the `cancelledAt` precedent), the save cannot stomp a
      // reason a concurrent transition just wrote.
      await repository.upsert(record!);

      const after = await repository.findById(seeded.internalOrderId);
      expect(after?.salesDocumentBlockReason).toBe('trigger-model-manual');
    });
  });

  describe('#4025 filter counts and placed-date sort', () => {
    const HOUR = 60 * 60 * 1000;
    const PAGE = { limit: 100, offset: 0 };

    /** Overlapping fixtures: several orders match more than one filter in a group. */
    async function seed(): Promise<{ openReturnIds: string[] }> {
      const ds = harness.getDataSource();
      const now = Date.now();
      // Overdue AND waiting in OpenLinker AND an actionable buyer note: one order
      // in all three groups, each counted once per group.
      await createTestOrderRecord(ds, {
        internalOrderId: 'ol_order_4025_a',
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        dispatchByAt: new Date(now - 2 * HOUR),
        fulfillmentBlockReason: 'routing-failed',
        hasBuyerNote: true,
      });
      // At risk AND due within 24 h: both late-to-ship members, counted once.
      await createTestOrderRecord(ds, {
        internalOrderId: 'ol_order_4025_b',
        sourceConnectionId: SOURCE_A,
        recordStatus: 'ready',
        dispatchByAt: new Date(now + 3 * HOUR),
      });
      // Buyer note on an order that is NOT ready: excluded by the filter's own
      // `recordStatus = 'ready'` rule, so excluded from the count too.
      await createTestOrderRecord(ds, {
        internalOrderId: 'ol_order_4025_c',
        sourceConnectionId: SOURCE_B,
        recordStatus: 'awaiting_mapping',
        hasBuyerNote: true,
      });
      // Open return, nothing else.
      await createTestOrderRecord(ds, {
        internalOrderId: 'ol_order_4025_d',
        sourceConnectionId: SOURCE_B,
        recordStatus: 'ready',
      });
      // Healthy order far from its deadline: in no group.
      await createTestOrderRecord(ds, {
        internalOrderId: 'ol_order_4025_e',
        sourceConnectionId: SOURCE_B,
        recordStatus: 'ready',
        dispatchByAt: new Date(now + 72 * HOUR),
      });
      return { openReturnIds: ['ol_order_4025_d', 'ol_order_4025_a'] };
    }

    it('should report each new count equal to the list total for the matching filter', async () => {
      const { openReturnIds } = await seed();
      const summary = await repository.countByHealth({ openReturnOrderIds: openReturnIds });

      const dueBefore = new Date(Date.now() + 24 * HOUR);
      expect(summary.dueWithin24h).toBe(await repository.countMany({ dueBefore }));
      expect(summary.hasBuyerNote).toBe(await repository.countMany({ hasBuyerNote: true }));
      expect(summary.openReturn).toBe(
        await repository.countMany({ hasOpenReturn: true, openReturnOrderIds: openReturnIds })
      );
      expect(summary.dueWithin24h).toBe(2);
      expect(summary.hasBuyerNote).toBe(1);
      expect(summary.openReturn).toBe(2);
    });

    it('should count each order once per attention group when it matches several members', async () => {
      const { openReturnIds } = await seed();
      const summary = await repository.countByHealth({ openReturnOrderIds: openReturnIds });

      // a (overdue + due) and b (at risk + due) -> 2, not 4.
      expect(summary.attention.lateToShip).toBe(2);
      // a (waiting) -> 1.
      expect(summary.attention.stuck).toBe(1);
      // a (buyer note + open return) and d (open return) -> 2, not 3.
      expect(summary.attention.toHandle).toBe(2);
    });

    it('should report zero open returns when no id list is supplied, without narrowing other counts', async () => {
      await seed();
      const summary = await repository.countByHealth({});

      expect(summary.openReturn).toBe(0);
      expect(summary.attention.toHandle).toBe(1);
      expect(summary.total).toBe(5);
    });

    it('should count by source with the source scope itself removed', async () => {
      await seed();
      const scoped = await repository.countByHealth({ sourceConnectionId: SOURCE_A });

      expect(scoped.total).toBe(2);
      expect(scoped.bySource).toEqual({ [SOURCE_A]: 2, [SOURCE_B]: 3 });
    });

    it('should sort by placed date with NULL dates last in both directions', async () => {
      const ds = harness.getDataSource();
      await createTestOrderRecord(ds, { internalOrderId: 'ol_order_4025_p_null', placedAt: null });
      await createTestOrderRecord(ds, {
        internalOrderId: 'ol_order_4025_p_old',
        placedAt: new Date('2026-10-01T10:00:00Z'),
      });
      await createTestOrderRecord(ds, {
        internalOrderId: 'ol_order_4025_p_new',
        placedAt: new Date('2026-11-01T10:00:00Z'),
      });

      const desc = await repository.findManyRows({ sort: 'placedAt', dir: 'desc' }, PAGE);
      const asc = await repository.findManyRows({ sort: 'placedAt', dir: 'asc' }, PAGE);

      expect(desc.map((r) => r.internalOrderId)).toEqual([
        'ol_order_4025_p_new',
        'ol_order_4025_p_old',
        'ol_order_4025_p_null',
      ]);
      expect(asc.map((r) => r.internalOrderId)).toEqual([
        'ol_order_4025_p_old',
        'ol_order_4025_p_new',
        'ol_order_4025_p_null',
      ]);
    });
  });
});
