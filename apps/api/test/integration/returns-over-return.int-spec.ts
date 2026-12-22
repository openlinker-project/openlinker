/**
 * Over-return refusal Integration Test (#4624)
 *
 * Live run 2026-12-21: three operator returns of the only unit sold were all
 * accepted. `recordReturn` now counts the units already advised per order line
 * (SQL over `returns` + `return_lines`) and refuses one more than was sold, so
 * only a real database proves the three rules the count states: declined
 * returns do not count, lines written off as never returned do not count, and
 * an acknowledged over-return is recorded anyway.
 *
 * @module apps/api/test/integration
 */
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  RETURN_CUSTODY_SERVICE_TOKEN,
  RETURNS_SERVICE_TOKEN,
  type IReturnCustodyService,
  type IReturnsService,
} from '@openlinker/core/returns';

import { createTestConnection } from './helpers/test-connection.helper';
import {
  getTestHarness,
  type IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from './setup';

describe('Return over-return refusal Integration', () => {
  let harness: IntegrationTestHarness;
  let connectionId: string;
  let internalOrderId: string;

  const returns = (): IReturnsService =>
    harness.getApp().get<IReturnsService>(RETURNS_SERVICE_TOKEN, { strict: false });

  const custody = (): IReturnCustodyService =>
    harness.getApp().get<IReturnCustodyService>(RETURN_CUSTODY_SERVICE_TOKEN, { strict: false });

  const orderLines = [{ id: 'item-1', quantity: 2, price: 42, sku: 'SKU-1', name: 'Krem' }];

  const record = (quantityAdvised: number, acknowledgeOverReturn?: boolean) =>
    returns().recordReturn({
      internalOrderId,
      sourceConnectionId: connectionId,
      lines: [{ sku: 'SKU-1', name: null, reason: 'other', quantityAdvised, note: null }],
      resolvableOrderLines: orderLines,
      acknowledgeOverReturn,
      actorUserId: null,
    });

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  beforeEach(async () => {
    connectionId = (await createTestConnection(harness.getDataSource(), { name: 'Shop' })).id;
    internalOrderId = await harness
      .getApp()
      .get<IIdentifierMappingService>(IDENTIFIER_MAPPING_SERVICE_TOKEN, { strict: false })
      .getOrCreateInternalId(CORE_ENTITY_TYPE.Order, 'ORD-9', connectionId);
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  it('should resolve the line to its order line and take the order line name', async () => {
    const created = await record(1);

    const stored = await returns().getReturn(created.id);
    expect(stored?.lines[0]?.resolvedOrderLineId).toBe('item-1');
    expect(stored?.lines[0]?.name).toBe('Krem');
  });

  it('should refuse a return that would bring the units returned above the units sold', async () => {
    await record(1);
    await record(1);

    await expect(record(1)).rejects.toMatchObject({ reason: 'over-returned' });
  });

  it('should not count a declined return or a line written off as never returned', async () => {
    const declined = await record(2);
    await harness
      .getDataSource()
      .query(`UPDATE "returns" SET "declinedAt" = now() WHERE "id" = $1`, [declined.id]);
    const writtenOff = await record(2);
    await harness
      .getDataSource()
      .query(`UPDATE "return_lines" SET "custodyState" = 'not_returned' WHERE "returnId" = $1`, [
        writtenOff.id,
      ]);

    await expect(record(2)).resolves.toBeDefined();
  });

  it('should not count a return the channel cancelled', async () => {
    const cancelled = await record(2);
    await harness
      .getDataSource()
      .query(`UPDATE "returns" SET "sourceCancelledSeenAt" = now() WHERE "id" = $1`, [
        cancelled.id,
      ]);

    await expect(record(2)).resolves.toBeDefined();
  });

  it('should record an acknowledged over-return', async () => {
    await record(2);

    await expect(record(1, true)).resolves.toBeDefined();
  });

  it('should refuse advising extra units on a return line past the units sold', async () => {
    const created = await record(2);
    const lineId = created.lines[0]?.id ?? '';

    await expect(custody().adviseExtra(lineId, { quantity: 1, orderLines })).rejects.toMatchObject({
      reason: 'over-returned',
    });
    await expect(
      custody().adviseExtra(lineId, { quantity: 1, orderLines, acknowledgeOverReturn: true })
    ).resolves.toBeDefined();
  });

  it('should tie an added line to its order line and count it towards the cap', async () => {
    const created = await record(1);

    const added = await custody().addLine(created.id, {
      quantity: 1,
      orderLineId: 'item-1',
      orderLines,
    });
    expect(added.resolvedOrderLineId).toBe('item-1');
    expect(added.name).toBe('Krem');

    await expect(
      custody().addLine(created.id, { quantity: 1, orderLineId: 'item-1', orderLines })
    ).rejects.toMatchObject({ reason: 'over-returned' });
    await expect(
      custody().addLine(created.id, { quantity: 1, orderLineId: 'item-404', orderLines })
    ).rejects.toMatchObject({ reason: 'unknown-order-line' });
  });
});
