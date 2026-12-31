/**
 * Marketplace Offers Sync End-to-End Integration Test
 *
 * Validates offer mapping population and follow-up job enqueueing.
 *
 * @module apps/worker/test/integration
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import { WorkerIntegrationTestHarness } from './setup';
import { createTestConnection } from './helpers/test-connection.helper';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { OfferManagerPort, OfferLister } from '@openlinker/core/listings';
import { IIntegrationsService } from '@openlinker/core/integrations';
import { JOB_ENQUEUE_TOKEN, SyncJobRepositoryPort } from '@openlinker/core/sync';
import { JobEnqueuePort, SyncJobRequest } from '@openlinker/core/sync';
import { SYNC_JOB_REPOSITORY_TOKEN } from '@openlinker/core/sync';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { IdentifierMappingOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { MarketplaceOffersSyncHandler } from '../../src/sync/handlers/marketplace-offers-sync.handler';

describe('Marketplace Offers Sync End-to-End Integration', () => {
  let harness: WorkerIntegrationTestHarness;
  let integrationsService: IIntegrationsService;
  let jobRepository: SyncJobRepositoryPort;
  let jobEnqueue: JobEnqueuePort;
  let dataSource: DataSource;

  beforeAll(async () => {
    harness = await getTestHarness();
    integrationsService = harness.get(INTEGRATIONS_SERVICE_TOKEN);
    jobRepository = harness.get(SYNC_JOB_REPOSITORY_TOKEN);
    jobEnqueue = harness.get(JOB_ENQUEUE_TOKEN);
    dataSource = harness.getDataSource();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  it('creates Offer mappings and enqueues follow-up job', async () => {
    const connection = await createTestConnection(dataSource, {
      platformType: 'allegro',
      status: 'active',
      adapterKey: 'allegro.publicapi.v1',
    });

    const productRepo = dataSource.getRepository(ProductOrmEntity);
    const variantRepo = dataSource.getRepository(ProductVariantOrmEntity);

    const product = productRepo.create({
      id: 'ol_product_1',
      name: 'Test Product',
      sku: null,
      price: null,
      description: null,
      images: null,
    });
    await productRepo.save(product);

    const variant = variantRepo.create({
      id: 'ol_variant_1',
      productId: product.id,
      sku: 'SKU-1',
      attributes: {},
    });
    await variantRepo.save(variant);

    const mockMarketplaceAdapter: OfferManagerPort & OfferLister = {
      updateOfferQuantity: jest.fn(),
      listOffers: jest.fn().mockResolvedValue({
        items: [{ offerId: 'offer-1', externalRef: 'SKU-1' }],
        nextCursor: '10',
      }),
    };

    jest.spyOn(integrationsService, 'getCapabilityAdapter').mockImplementation(
      async (_connectionId: string, capability: string) => {
        if (capability === 'OfferManager') {
          return mockMarketplaceAdapter as unknown as OfferManagerPort;
        }
        throw new Error(`Unsupported capability: ${capability}`);
      },
    );

    const offersSyncJob = await jobRepository.createIfNotExistsByIdempotencyKey({
      jobType: 'marketplace.offers.sync',
      connectionId: connection.id,
      payload: {
        schemaVersion: 1,
        limit: 50,
        cursor: null,
      },
      idempotencyKey: `offers-sync-${randomUUID()}`,
      maxAttempts: 10,
    });

    const enqueueSpy = jest.spyOn(jobEnqueue, 'enqueueJob');
    const handler = harness.get(MarketplaceOffersSyncHandler);

    await handler.execute(offersSyncJob);

    const mappingRepo = dataSource.getRepository(IdentifierMappingOrmEntity);
    const offerMappings = await mappingRepo.find({
      where: { entityType: 'Offer', connectionId: connection.id },
    });

    expect(offerMappings).toHaveLength(1);
    expect(offerMappings[0]?.externalId).toBe('offer-1');
    expect(offerMappings[0]?.internalId).toBe('ol_variant_1');

    expect(enqueueSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: 'marketplace.offers.sync',
        connectionId: connection.id,
        payload: expect.objectContaining({
          cursor: '10',
          limit: 50,
        }),
      }),
    );
  });

  it('should read every page again when a full scan of the same offers is repeated', async () => {
    const connection = await createTestConnection(dataSource, {
      platformType: 'allegro',
      status: 'active',
      adapterKey: 'allegro.publicapi.v1',
    });

    // Offset paging, as Allegro does it: every scan of the same offers walks the same cursors.
    const pages = ['offer-1', 'offer-2', 'offer-3'];
    const readCursors: Array<string | null> = [];
    const adapter: OfferManagerPort & OfferLister = {
      updateOfferQuantity: jest.fn(),
      listOffers: jest.fn().mockImplementation(({ cursor }: { cursor?: string | null }) => {
        readCursors.push(cursor ?? null);
        const offset = Number(cursor ?? 0);
        return Promise.resolve({
          items: [{ offerId: pages[offset], externalRef: null }],
          nextCursor: offset + 1 < pages.length ? String(offset + 1) : null,
        });
      }),
    };
    jest
      .spyOn(integrationsService, 'getCapabilityAdapter')
      .mockResolvedValue(adapter as unknown as OfferManagerPort);

    const handler = harness.get(MarketplaceOffersSyncHandler);
    const enqueueSpy = jest.spyOn(jobEnqueue, 'enqueueJob');

    // Follows a scan the way the intake and the runner do: a request that the
    // queue or the job table already knows is not run again.
    const runFullScan = async (): Promise<void> => {
      let request: SyncJobRequest | null = {
        jobType: 'marketplace.offers.sync',
        connectionId: connection.id,
        payload: { schemaVersion: 1, limit: 1, cursor: null, feedType: 'offers' },
        idempotencyKey: `manual:${randomUUID()}`,
      };
      while (request) {
        const job = await jobRepository.createIfNotExistsByIdempotencyKey({
          ...request,
          maxAttempts: 10,
        });
        enqueueSpy.mockClear();
        await handler.execute(job);
        const followUp = enqueueSpy.mock.results[0];
        const accepted = followUp ? !(await followUp.value).isExisting : false;
        request = accepted ? enqueueSpy.mock.calls[0][0] : null;
      }
    };

    await runFullScan();
    expect(readCursors).toEqual([null, '1', '2']);

    readCursors.length = 0;
    await runFullScan();
    expect(readCursors).toEqual([null, '1', '2']);
  });
});
