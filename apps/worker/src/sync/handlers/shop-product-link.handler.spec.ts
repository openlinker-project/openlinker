import { ShopProductLinkBlockedException } from '@openlinker/core/listings';
import { ContendedWriteError, SyncJobExecutionError, type SyncJob } from '@openlinker/core/sync';

import { ShopProductLinkHandler } from './shop-product-link.handler';

const JOB = {
  id: 'job-1',
  jobType: 'shop.product.link',
  connectionId: 'shop-1',
  payload: { schemaVersion: 1, checkId: 'check-1' },
} as unknown as SyncJob;

describe('ShopProductLinkHandler', () => {
  let links: { run: jest.Mock };
  let lock: { acquire: jest.Mock; release: jest.Mock };
  let handler: ShopProductLinkHandler;

  beforeEach(() => {
    links = { run: jest.fn().mockResolvedValue('done') };
    lock = { acquire: jest.fn().mockResolvedValue('token'), release: jest.fn() };
    handler = new ShopProductLinkHandler(
      links as never,
      lock as never,
      { get: jest.fn() } as never
    );
  });

  it('should run one piece of the check under the lock of its shop', async () => {
    expect(await handler.execute(JOB)).toEqual({ outcome: 'ok' });

    expect(links.run).toHaveBeenCalledWith(
      { connectionId: 'shop-1', checkId: 'check-1' },
      { maxDurationMs: 60_000 }
    );
    expect(lock.release).toHaveBeenCalledWith('shop:product:link:shop-1', 'token');
  });

  it('should wait, not end as done, while another job works on the shop', async () => {
    lock.acquire.mockResolvedValue(null);

    await expect(handler.execute(JOB)).rejects.toBeInstanceOf(ContendedWriteError);
    expect(links.run).not.toHaveBeenCalled();
  });

  it('should not retry a shop that cannot be checked', async () => {
    links.run.mockRejectedValue(
      new ShopProductLinkBlockedException('shop-1', 'shop-not-supported')
    );

    expect(await handler.execute(JOB)).toEqual({ outcome: 'business_failure' });
  });

  it('should retry anything else and release the lock', async () => {
    links.run.mockRejectedValue(new Error('timeout'));

    await expect(handler.execute(JOB)).rejects.toBeInstanceOf(SyncJobExecutionError);
    expect(lock.release).toHaveBeenCalled();
  });

  it('should refuse a payload without a check', async () => {
    await expect(handler.execute({ ...JOB, payload: {} } as SyncJob)).rejects.toBeInstanceOf(
      SyncJobExecutionError
    );
  });
});
