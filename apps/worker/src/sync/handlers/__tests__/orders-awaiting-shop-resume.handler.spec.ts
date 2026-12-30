import type { IOrderProvisioningResumeService } from '@openlinker/core/orders';
import { SyncJobExecutionError, type SyncJob } from '@openlinker/core/sync';
import { OrdersAwaitingShopResumeHandler } from '../orders-awaiting-shop-resume.handler';

describe('OrdersAwaitingShopResumeHandler', () => {
  const resumeOrdersAwaitingShop = jest.fn();
  const handler = new OrdersAwaitingShopResumeHandler({
    resumeOrdersAwaitingShop,
  } as unknown as IOrderProvisioningResumeService);
  const job = {
    id: 'job-1',
    jobType: 'orders.awaitingShop.resume',
    connectionId: 'c-1',
  } as SyncJob;

  it('should drive the waiting orders of every account', async () => {
    resumeOrdersAwaitingShop.mockResolvedValueOnce(undefined);
    await expect(handler.execute(job)).resolves.toEqual({ outcome: 'ok' });
    expect(resumeOrdersAwaitingShop).toHaveBeenCalledWith();
  });

  it('should fail the job, so it is tried again, when the orders could not be read', async () => {
    resumeOrdersAwaitingShop.mockRejectedValueOnce(new Error('database is down'));
    const run = handler.execute(job);
    await expect(run).rejects.toBeInstanceOf(SyncJobExecutionError);
    await expect(run).rejects.toThrow('database is down');
  });
});
