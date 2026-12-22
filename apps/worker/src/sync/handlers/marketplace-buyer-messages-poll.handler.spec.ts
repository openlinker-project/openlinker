/**
 * Marketplace Buyer Messages Poll Handler Tests (#3608 review)
 *
 * @module apps/worker/src/sync/handlers
 */
import type { IBuyerMessagesService } from '@openlinker/core/buyer-messages';
import { SyncJobExecutionError, type SyncJob } from '@openlinker/core/sync';
import { MarketplaceBuyerMessagesPollHandler } from './marketplace-buyer-messages-poll.handler';

function job(): SyncJob {
  return {
    id: 'job-1',
    jobType: 'marketplace.buyerMessages.poll',
    connectionId: 'conn-1',
    payload: { schemaVersion: 1 },
    status: 'running',
    idempotencyKey: 'buyerMessages:poll:conn-1:2026-12-21T10:00',
    attempts: 1,
    maxAttempts: 10,
    nextRunAt: new Date(),
    lockedAt: new Date(),
    lockedBy: 'worker-1',
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as SyncJob;
}

describe('MarketplaceBuyerMessagesPollHandler', () => {
  let service: jest.Mocked<Pick<IBuyerMessagesService, 'pollConnection'>>;
  let handler: MarketplaceBuyerMessagesPollHandler;

  beforeEach(() => {
    service = { pollConnection: jest.fn() };
    handler = new MarketplaceBuyerMessagesPollHandler(service as unknown as IBuyerMessagesService);
  });

  it('should poll the job connection and report ok when the sweep runs', async () => {
    service.pollConnection.mockResolvedValue({
      skipped: null,
      threadsSeen: 20,
      ordersTouched: 3,
      threadsLinked: 1,
      sweepCompleted: false,
    });

    await expect(handler.execute(job())).resolves.toEqual({ outcome: 'ok' });
    expect(service.pollConnection).toHaveBeenCalledWith('conn-1');
  });

  it('should report ok when the channel reads no threads or has no access', async () => {
    service.pollConnection.mockResolvedValue({ skipped: 'access-missing', threadsSeen: 0, ordersTouched: 0 });

    await expect(handler.execute(job())).resolves.toEqual({ outcome: 'ok' });
  });

  it('should fail the job when the poll throws, so the runner retries it', async () => {
    service.pollConnection.mockRejectedValue(new Error('token expired'));

    const err: unknown = await handler.execute(job()).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SyncJobExecutionError);
    expect((err as Error).message).toContain('token expired');
  });
});
