import type { IOfferMappingSyncService } from '@openlinker/core/listings';
import type { IOrderProvisioningResumeService } from '@openlinker/core/orders';
import type { SyncJob } from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import { MarketplaceOffersRelinkHandler } from '../marketplace-offers-relink.handler';

describe('MarketplaceOffersRelinkHandler', () => {
  const job = {
    id: 'job-1',
    jobType: 'marketplace.offers.relink',
    connectionId: 'connection-1',
    payload: { schemaVersion: 1 },
  } as unknown as SyncJob;
  const relink = jest.fn();
  const resumeOrdersAwaitingOffer = jest.fn();
  const handler = new MarketplaceOffersRelinkHandler(
    { relink } as unknown as IOfferMappingSyncService,
    { resumeOrdersAwaitingOffer } as unknown as IOrderProvisioningResumeService
  );

  beforeEach(() => jest.resetAllMocks());

  it('should start the orders that waited for each newly linked offer', async () => {
    relink.mockResolvedValue({ checked: 3, linkedOfferIds: ['offer-1', 'offer-2'] });

    await expect(handler.execute(job)).resolves.toEqual({ outcome: 'ok' });

    expect(relink).toHaveBeenCalledWith('connection-1');
    expect(resumeOrdersAwaitingOffer.mock.calls).toEqual([
      [{ connectionId: 'connection-1', externalOfferId: 'offer-1' }],
      [{ connectionId: 'connection-1', externalOfferId: 'offer-2' }],
    ]);
  });

  it('should look for no orders when nothing was linked', async () => {
    relink.mockResolvedValue({ checked: 0, linkedOfferIds: [] });

    await handler.execute(job);

    expect(resumeOrdersAwaitingOffer).not.toHaveBeenCalled();
  });

  it('should fail the job when the second try fails', async () => {
    relink.mockRejectedValue(new Error('database is down'));

    await expect(handler.execute(job)).rejects.toBeInstanceOf(SyncJobExecutionError);
  });
});
