/**
 * Marketplace Refunds Poll Handler - unit tests (#4695)
 *
 * @module apps/worker/src/sync/handlers
 */
import type { IOrderRefundFeedService } from '@openlinker/core/orders';
import { SyncJobExecutionError, type SyncJob } from '@openlinker/core/sync';

import { MarketplaceRefundsPollHandler } from '../marketplace-refunds-poll.handler';

const job = (payload: Record<string, unknown>): SyncJob =>
  ({
    id: 'job-1',
    connectionId: 'conn-1',
    jobType: 'marketplace.refunds.poll',
    payload,
  }) as unknown as SyncJob;

describe('MarketplaceRefundsPollHandler', () => {
  let pollSourceRefunds: jest.Mock;
  let handler: MarketplaceRefundsPollHandler;

  beforeEach(() => {
    pollSourceRefunds = jest
      .fn()
      .mockResolvedValue({ skipped: null, reported: 0, enqueued: 0, unknownOrders: 0 });
    handler = new MarketplaceRefundsPollHandler({
      pollSourceRefunds,
    } as unknown as IOrderRefundFeedService);
  });

  it('should poll the connection of the job with its cursor key', async () => {
    await expect(handler.execute(job({ schemaVersion: 1, cursorKey: 'key' }))).resolves.toEqual({
      outcome: 'ok',
    });
    expect(pollSourceRefunds).toHaveBeenCalledWith('conn-1', 'key');
  });

  it('should refuse a payload without a cursor key', async () => {
    await expect(handler.execute(job({ schemaVersion: 1 }))).rejects.toBeInstanceOf(
      SyncJobExecutionError
    );
    expect(pollSourceRefunds).not.toHaveBeenCalled();
  });

  it('should fail the job when the poll fails, and keep the cause', async () => {
    const cause = new Error('InPost is down');
    pollSourceRefunds.mockRejectedValue(cause);
    await expect(handler.execute(job({ cursorKey: 'key' }))).rejects.toMatchObject({
      name: 'SyncJobExecutionError',
      message: expect.stringContaining('InPost is down') as unknown,
    });
  });
});
