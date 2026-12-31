/**
 * Marketplace Order Sync Handler Tests
 *
 * Pins that the refund observation that follows an ingestion is best-effort:
 * a failure inside it must neither fail nor retry the ingestion that already
 * succeeded.
 *
 * @module apps/worker/src/sync/handlers
 */
import type { ConfigService } from '@nestjs/config';
import type { SyncJob } from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import type {
  IOrderIngestionService,
  IOrderRefundObservationService,
} from '@openlinker/core/orders';
import { OrderPlacedBeforeSyncStartError } from '@openlinker/core/orders';
import { MarketplaceOrderSyncHandler } from './marketplace-order-sync.handler';

describe('MarketplaceOrderSyncHandler', () => {
  let syncOrderFromSource: jest.Mock;
  let observeSourceRefunds: jest.Mock;
  let discoverReturnsForOrder: jest.Mock;
  let settleChannelRefunds: jest.Mock;
  let handler: MarketplaceOrderSyncHandler;

  const job = {
    id: 'job-1',
    jobType: 'marketplace.order.sync',
    connectionId: 'conn-1',
    payload: { schemaVersion: 1, externalOrderId: 'ext-1', eventKey: 'evt-1' },
  } as unknown as SyncJob;

  beforeEach(() => {
    syncOrderFromSource = jest.fn().mockResolvedValue([]);
    observeSourceRefunds = jest.fn().mockResolvedValue({});
    discoverReturnsForOrder = jest.fn().mockResolvedValue(0);
    settleChannelRefunds = jest.fn().mockResolvedValue(0);
    handler = new MarketplaceOrderSyncHandler(
      { syncOrderFromSource } as unknown as IOrderIngestionService,
      { observeSourceRefunds } as unknown as IOrderRefundObservationService,
      { get: jest.fn().mockReturnValue(undefined) } as unknown as ConfigService,
      { discoverReturnsForOrder } as never,
      { settleChannelRefunds } as never
    );
  });

  it('should discover returns reported inside the order, and never fail the sync over it (#4624)', async () => {
    discoverReturnsForOrder.mockRejectedValueOnce(new Error('Erli down'));

    await expect(handler.execute(job)).resolves.toEqual({ outcome: 'ok' });
    expect(discoverReturnsForOrder).toHaveBeenCalledWith('conn-1', 'ext-1');
  });

  it('should report an order the floor held back as ok with its reason, and observe nothing (#4776)', async () => {
    syncOrderFromSource.mockRejectedValue(
      new OrderPlacedBeforeSyncStartError(
        'conn-1',
        'ext-1',
        '2026-12-30T22:00:00Z',
        new Date('2026-12-31T09:00:00Z')
      )
    );

    await expect(handler.execute(job)).resolves.toEqual({
      outcome: 'ok',
      outcomeReason: 'order_placed_before_sync_start',
    });
    expect(observeSourceRefunds).not.toHaveBeenCalled();
    expect(discoverReturnsForOrder).not.toHaveBeenCalled();
  });

  it('should observe refunds after a successful ingestion', async () => {
    const result = await handler.execute(job);

    expect(result).toEqual({ outcome: 'ok' });
    expect(observeSourceRefunds).toHaveBeenCalledWith('conn-1', 'ext-1');
  });

  it('should still report ok when the refund observation throws', async () => {
    observeSourceRefunds.mockRejectedValue(new Error('payments scope missing'));

    await expect(handler.execute(job)).resolves.toEqual({ outcome: 'ok' });
    expect(syncOrderFromSource).toHaveBeenCalledTimes(1);
  });

  it('should fail the job and skip the observation when the ingestion itself throws', async () => {
    syncOrderFromSource.mockRejectedValue(new Error('boom'));

    await expect(handler.execute(job)).rejects.toThrow(SyncJobExecutionError);
    expect(observeSourceRefunds).not.toHaveBeenCalled();
  });

  it('should settle the returns a channel refund names, and only when one was observed (#4624 E2)', async () => {
    const refund = {
      externalRefundId: 'rf-1',
      amount: '10.00',
      currency: 'PLN',
      occurredAt: new Date(),
      lines: [{ sourceOrderLineId: 'li-1' }],
    };
    observeSourceRefunds.mockResolvedValueOnce({
      observed: 1,
      recorded: 1,
      alreadyRecorded: 0,
      rejected: 0,
      internalOrderId: 'ol_order_1',
      refunds: [refund],
    });

    await handler.execute(job);
    expect(settleChannelRefunds).toHaveBeenCalledWith('ol_order_1', [refund]);

    settleChannelRefunds.mockClear();
    await handler.execute(job);
    expect(settleChannelRefunds).not.toHaveBeenCalled();
  });
});
