/**
 * Bulk Offer Creation Submit Service Tests (#736)
 *
 * Covers happy-path fan-out, partial-enqueue failure → batch flipped to
 * `'failed'`, the level-triggered terminal-status derivation on a partial
 * reconcile (#1741 review #1), capability check propagation, empty-productIds
 * guard, the per-variant #1741 branches (precedence, exclusion, identifier
 * enforcement incl. zero-padded GTIN collision, expanded-offer ceiling,
 * override-key/currency guards), and the `getBatch` read.
 *
 * @module libs/core/src/listings/application/services/__tests__
 */

import { UnprocessableEntityException } from '@nestjs/common';
import { MasterCatalogConnectionNotConfiguredException } from '../../../domain/exceptions/master-catalog-connection-not-configured.exception';

import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { OfferManagerPort } from '@openlinker/core/listings';
import type { IProductsService, ProductVariant } from '@openlinker/core/products';
import type { IInventoryQueryService } from '@openlinker/core/inventory';

import type { OfferCreationRecord } from '../../../domain/entities/offer-creation-record.entity';
import { BulkListingBatch } from '../../../domain/entities/bulk-listing-batch.entity';
import { EmptyBulkSubmissionException } from '../../../domain/exceptions/empty-bulk-submission.exception';
import { AllVariantsAlreadyListedException } from '../../../domain/exceptions/all-variants-already-listed.exception';
import { InvalidEanException } from '../../../domain/exceptions/invalid-ean.exception';
import { DuplicateBatchEanException } from '../../../domain/exceptions/duplicate-batch-ean.exception';
import { CurrencyMismatchException } from '../../../domain/exceptions/currency-mismatch.exception';
import { InvalidOverrideKeyException } from '../../../domain/exceptions/invalid-override-key.exception';
import { ExpandedOfferCeilingExceededException } from '../../../domain/exceptions/expanded-offer-ceiling-exceeded.exception';
import { DuplicateBulkBatchIdempotencyKeyError } from '../../../domain/exceptions/duplicate-bulk-batch-idempotency-key.error';
import { MasterStockNotSyncedException } from '../../../domain/exceptions/master-stock-not-synced.exception';
import { AvailabilityUnknownError } from '../../../domain/exceptions/availability-unknown.error';
import type { BulkListingBatchRepositoryPort } from '../../../domain/ports/bulk-listing-batch-repository.port';
import type { OfferCreationRecordRepositoryPort } from '../../../domain/ports/offer-creation-record-repository.port';
import type { OfferMappingRepositoryPort } from '../../../domain/ports/offer-mapping-repository.port';
import type { IOfferCreationEnqueueService } from '../../interfaces/offer-creation-enqueue.service.interface';
import { BulkListingSubmitService } from '../bulk-listing-submit.service';

describe('BulkListingSubmitService', () => {
  let service: BulkListingSubmitService;
  let bulkBatchRepo: jest.Mocked<BulkListingBatchRepositoryPort>;
  let offerCreationRecords: jest.Mocked<OfferCreationRecordRepositoryPort>;
  let offerMappings: jest.Mocked<Pick<OfferMappingRepositoryPort, 'countByConnectionAndVariants'>>;
  let enqueueService: jest.Mocked<IOfferCreationEnqueueService>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let products: jest.Mocked<
    Pick<IProductsService, 'getVariant' | 'getVariantsByProductId' | 'getVariantsByIds'>
  >;
  let inventoryQuery: jest.Mocked<Pick<IInventoryQueryService, 'getAvailabilityByVariantIds'>>;

  const connectionId = 'conn-1';
  const initiatedBy = 'user-1';

  // Default adapters advertise the catalog-product-reader capability
  // (findProductsByBarcode + getProduct) so they behave like Allegro — a catalog
  // auto-grouper that drops barcode-less siblings. Pass `catalogReader: false`
  // for the explicit-grouping (Erli) case.
  const adapterWith = (
    createOffer: jest.Mock | undefined,
    opts: { catalogReader?: boolean } = {}
  ): OfferManagerPort =>
    ({
      ...(createOffer ? { createOffer } : {}),
      ...((opts.catalogReader ?? true)
        ? { findProductsByBarcode: jest.fn(), getProduct: jest.fn() }
        : {}),
    }) as unknown as OfferManagerPort;

  /** Minimal `getAdapter` resolution for a given declared variant-grouping model (#1924). */
  const adapterResolutionWith = (
    variantGrouping?: 'catalog-implicit' | 'explicit-group' | 'parent-child'
  ): Awaited<ReturnType<IIntegrationsService['getAdapter']>> =>
    ({
      connection: { config: { masterCatalogConnectionId: 'master-1' } },
      metadata: {
        adapterKey: 'test.adapter.v1',
        platformType: 'test',
        supportedCapabilities: ['OfferManager'],
        ...(variantGrouping ? { variantGrouping } : {}),
      },
    }) as unknown as Awaited<ReturnType<IIntegrationsService['getAdapter']>>;

  const variant = (overrides: Partial<ProductVariant> & Pick<ProductVariant, 'id' | 'productId'>): ProductVariant => ({
    sku: null,
    attributes: null,
    ean: null,
    gtin: null,
    ...overrides,
  });

  const makeBatch = (overrides: Partial<BulkListingBatch> = {}): BulkListingBatch =>
    new BulkListingBatch(
      overrides.id ?? 'batch-1',
      overrides.connectionId ?? connectionId,
      overrides.initiatedBy ?? initiatedBy,
      overrides.status ?? 'pending',
      overrides.totalCount ?? 3,
      overrides.succeededCount ?? 0,
      overrides.failedCount ?? 0,
      overrides.sharedConfig ?? {},
      overrides.createdAt ?? new Date('2026-05-17T10:00:00Z'),
      overrides.updatedAt ?? new Date('2026-05-17T10:00:00Z')
    );

  beforeEach(() => {
    bulkBatchRepo = {
      create: jest.fn().mockResolvedValue(makeBatch()),
      findById: jest.fn(),
      incrementCounters: jest.fn(),
      updateStatus: jest.fn().mockImplementation((id: string, status: string) =>
        Promise.resolve(makeBatch({ id, status: status as never }))
      ),
      updateTotalCount: jest.fn().mockImplementation((id: string, totalCount: number) =>
        Promise.resolve(makeBatch({ id, totalCount }))
      ),
      // Default: no batch holds any key yet.
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      clearIdempotencyKey: jest.fn().mockResolvedValue(undefined),
      reclassifySucceededChildAsFailed: jest.fn(),
    };
    offerCreationRecords = {
      create: jest.fn(),
      findById: jest.fn(),
      findLatestByVariantAndConnection: jest.fn(),
      findByExternalOfferIdAndConnectionId: jest.fn(),
      updateStatus: jest.fn(),
      updateExternalOfferId: jest.fn(),
      updateExternalIdAndStatus: jest.fn(),
      markFailedIfPending: jest.fn(),
      findByBulkBatchId: jest.fn().mockResolvedValue([]),
      updateClassificationReport: jest.fn(),
      resetForRetry: jest.fn(),
      deleteById: jest.fn().mockResolvedValue(undefined),
    };
    offerMappings = {
      // Default: nothing already listed on the connection.
      countByConnectionAndVariants: jest.fn().mockResolvedValue(new Map<string, number>()),
    };
    enqueueService = {
      enqueueCreation: jest
        .fn()
        .mockImplementation((input: { internalVariantId: string }) =>
          Promise.resolve({
            jobId: `job-${input.internalVariantId}`,
            offerCreationRecord: {
              id: `record-${input.internalVariantId}`,
              internalVariantId: input.internalVariantId,
              connectionId,
            } as unknown as OfferCreationRecord,
          })
        ),
    };

    integrations = {
      // Default: no declared variantGrouping → resolves to the locked
      // 'parent-child' default (#1924). Tests exercising a specific model
      // override this per-case.
      getAdapter: jest.fn().mockResolvedValue(adapterResolutionWith()),
      getCapabilityAdapter: jest.fn().mockResolvedValue(adapterWith(jest.fn())),
      listCapabilityAdapters: jest.fn(),
      resolveAdapterMetadata: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    // Default: every id resolves to an unknown variant → passthrough (pre-#824
    // behaviour). Multi-variant tests override per-id.
    products = {
      getVariant: jest.fn().mockResolvedValue(null),
      getVariantsByProductId: jest.fn().mockResolvedValue([]),
      getVariantsByIds: jest.fn().mockResolvedValue([]),
    };
    inventoryQuery = {
      getAvailabilityByVariantIds: jest.fn().mockResolvedValue([]),
    };

    service = new BulkListingSubmitService(
      bulkBatchRepo,
      offerCreationRecords,
      offerMappings as unknown as OfferMappingRepositoryPort,
      enqueueService,
      integrations,
      products as unknown as IProductsService,
      inventoryQuery as unknown as IInventoryQueryService
    );
  });

  describe('submit', () => {
    it('should refuse before creating the batch when the connection has no master catalogue (#4457)', async () => {
      integrations.getAdapter.mockResolvedValue({
        ...adapterResolutionWith(),
        connection: { config: { environment: 'sandbox' } },
      } as unknown as Awaited<ReturnType<IIntegrationsService['getAdapter']>>);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a'],
          sharedConfig: { stock: 5, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(MasterCatalogConnectionNotConfiguredException);
      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('persists the batch, fans out enqueues, returns batchId + positional jobIds, advances to running', async () => {
      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a', 'v-b', 'v-c'],
        sharedConfig: { stock: 5, publishImmediately: false },
      });

      expect(bulkBatchRepo.create).toHaveBeenCalledWith({
        connectionId,
        initiatedBy,
        totalCount: 3,
        sharedConfig: { stock: 5, publishImmediately: false },
      });
      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(3);
      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toEqual({
        internalVariantId: 'v-a',
        connectionId,
        stock: 5,
        publishImmediately: false,
        bulkBatchId: 'batch-1',
        generateDescription: false,
      });
      expect(result).toEqual({
        batchId: 'batch-1',
        jobIds: ['job-v-a', 'job-v-b', 'job-v-c'],
        skippedAlreadyListedCount: 0,
        skippedAvailabilityUnknownCount: 0,
        skippedInvalidEanCount: 0,
      });
      expect(bulkBatchRepo.updateStatus).toHaveBeenCalledWith('batch-1', 'running');
    });

    it('merges per-product overrides over the shared config (per-product wins per field)', async () => {
      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a', 'ol_variant_b'],
        sharedConfig: {
          stock: 5,
          publishImmediately: false,
          price: { amount: 10, currency: 'PLN' },
        },
        perProductOverrides: {
          ol_variant_b: {
            stock: 99,
            price: { amount: 20, currency: 'PLN' },
          },
        },
      });

      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        stock: 5,
        price: { amount: 10, currency: 'PLN' },
      });
      expect(enqueueService.enqueueCreation.mock.calls[1][0]).toMatchObject({
        internalVariantId: 'ol_variant_b',
        stock: 99,
        price: { amount: 20, currency: 'PLN' },
      });
    });

    it('preserves shared platformParams when a per-product override has none, and deep-merges when it does (#808)', async () => {
      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a', 'ol_variant_b'],
        sharedConfig: {
          stock: 5,
          publishImmediately: false,
          overrides: {
            platformParams: { deliveryPolicyId: 'dp-shared', handlingTime: 'PT24H' },
          },
        },
        perProductOverrides: {
          // Row override carries category/card but NO platformParams — the
          // shared deliveryPolicyId must still flow through (the bug: a
          // wholesale replace dropped it → DefaultShippingRatesNotFound).
          ol_variant_a: { overrides: { categoryId: '257933', productCardId: 'card-a' } },
          // Row override with its own platformParams — deep-merged: per-product
          // key wins, shared sibling key survives.
          ol_variant_b: { overrides: { platformParams: { deliveryPolicyId: 'dp-b' } } },
        },
      });

      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        overrides: {
          categoryId: '257933',
          productCardId: 'card-a',
          platformParams: { deliveryPolicyId: 'dp-shared', handlingTime: 'PT24H' },
        },
      });
      expect(enqueueService.enqueueCreation.mock.calls[1][0]).toMatchObject({
        internalVariantId: 'ol_variant_b',
        overrides: {
          platformParams: { deliveryPolicyId: 'dp-b', handlingTime: 'PT24H' },
        },
      });
    });

    it('replaces overrides.parameters wholesale per-product, else inherits shared (#1071)', async () => {
      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a', 'ol_variant_b'],
        sharedConfig: {
          stock: 5,
          publishImmediately: false,
          overrides: {
            parameters: [{ id: 'shared-1', values: ['S'], section: 'offer' }],
          },
        },
        perProductOverrides: {
          // No row params → inherit the shared parameters.
          ol_variant_a: { overrides: { categoryId: '257933' } },
          // Row params → REPLACE the shared set wholesale (a row supplies the
          // complete param set for its own category).
          ol_variant_b: { overrides: { parameters: [{ id: 'row-1', values: ['R'], section: 'product' }] } },
        },
      });

      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        overrides: { parameters: [{ id: 'shared-1', values: ['S'], section: 'offer' }] },
      });
      expect(enqueueService.enqueueCreation.mock.calls[1][0]).toMatchObject({
        internalVariantId: 'ol_variant_b',
        overrides: { parameters: [{ id: 'row-1', values: ['R'], section: 'product' }] },
      });
    });

    it('forwards AI flags from shared config into every enqueue call', async () => {
      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: {
          stock: 1,
          publishImmediately: false,
          generateDescription: true,
          descriptionTone: 'detailed',
        },
      });

      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        generateDescription: true,
        descriptionTone: 'detailed',
      });
    });

    it('throws EmptyBulkSubmissionException without touching repos when productIds is empty', async () => {
      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: [],
          sharedConfig: { stock: 5, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(EmptyBulkSubmissionException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('reconciles totalCount to the number enqueued + advances to running when an enqueue rejects mid-fan-out (#1741)', async () => {
      enqueueService.enqueueCreation
        .mockResolvedValueOnce({
          jobId: 'job-1',
          offerCreationRecord: {} as unknown as OfferCreationRecord,
        })
        .mockRejectedValueOnce(new Error('Redis Streams write failed'));

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a', 'v-b', 'v-c'],
          sharedConfig: { stock: 5, publishImmediately: false },
        })
      ).rejects.toThrow('Redis Streams write failed');

      // Partial fan-out (1 of 3 enqueued): totalCount reconciled to 1 so the
      // #737 counter gate can terminate, then advanced to 'running' - never
      // 'failed' (that would strand the one enqueued child's counters).
      expect(bulkBatchRepo.updateTotalCount).toHaveBeenCalledWith('batch-1', 1);
      expect(bulkBatchRepo.updateStatus).toHaveBeenCalledWith('batch-1', 'running');
      expect(bulkBatchRepo.updateStatus).not.toHaveBeenCalledWith('batch-1', 'failed');
    });

    it('derives the terminal status (level-triggered) when every enqueued child already terminated before reconcile (#1741 review #1)', async () => {
      // 1 of 3 enqueued, then the 2nd enqueue rejects. By the time the catch
      // reconciles totalCount down to 1, the one enqueued child has ALREADY
      // terminated (succeeded) — the edge-triggered #737 gate never re-fires,
      // so the reconcile path must itself derive + set the terminal status
      // instead of flipping to 'running' (which would strand the batch).
      enqueueService.enqueueCreation
        .mockResolvedValueOnce({
          jobId: 'job-1',
          offerCreationRecord: {} as unknown as OfferCreationRecord,
        })
        .mockRejectedValueOnce(new Error('stream down'));
      bulkBatchRepo.updateTotalCount.mockResolvedValueOnce(
        makeBatch({ id: 'batch-1', totalCount: 1, succeededCount: 1, failedCount: 0 })
      );

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a', 'v-b', 'v-c'],
          sharedConfig: { stock: 5, publishImmediately: false },
        })
      ).rejects.toThrow('stream down');

      expect(bulkBatchRepo.updateTotalCount).toHaveBeenCalledWith('batch-1', 1);
      // Batch reached its terminal state, not left in 'running'.
      expect(bulkBatchRepo.updateStatus).toHaveBeenCalledWith('batch-1', 'completed');
      expect(bulkBatchRepo.updateStatus).not.toHaveBeenCalledWith('batch-1', 'running');
    });

    it('derives partially-failed (level-triggered) for a mixed finished reconcile (#1741 review #1)', async () => {
      enqueueService.enqueueCreation
        .mockResolvedValueOnce({
          jobId: 'job-1',
          offerCreationRecord: {} as unknown as OfferCreationRecord,
        })
        .mockResolvedValueOnce({
          jobId: 'job-2',
          offerCreationRecord: {} as unknown as OfferCreationRecord,
        })
        .mockRejectedValueOnce(new Error('stream down'));
      bulkBatchRepo.updateTotalCount.mockResolvedValueOnce(
        makeBatch({ id: 'batch-1', totalCount: 2, succeededCount: 1, failedCount: 1 })
      );

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a', 'v-b', 'v-c'],
          sharedConfig: { stock: 5, publishImmediately: false },
        })
      ).rejects.toThrow('stream down');

      expect(bulkBatchRepo.updateStatus).toHaveBeenCalledWith('batch-1', 'partially-failed');
      expect(bulkBatchRepo.updateStatus).not.toHaveBeenCalledWith('batch-1', 'running');
    });

    it('flips terminal failed when the very first enqueue rejects (nothing enqueued, #1741)', async () => {
      enqueueService.enqueueCreation.mockRejectedValueOnce(new Error('Redis down'));

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a', 'v-b'],
          sharedConfig: { stock: 5, publishImmediately: false },
        })
      ).rejects.toThrow('Redis down');

      expect(bulkBatchRepo.updateStatus).toHaveBeenCalledWith('batch-1', 'failed');
      expect(bulkBatchRepo.updateTotalCount).not.toHaveBeenCalled();
    });

    it('does not crash when the failed-status flip itself also fails (best-effort)', async () => {
      enqueueService.enqueueCreation.mockRejectedValueOnce(new Error('downstream-fail'));
      bulkBatchRepo.updateStatus.mockRejectedValueOnce(new Error('db-down'));

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toThrow('downstream-fail');
    });

    it('propagates connection / capability exceptions from getCapabilityAdapter (no batch row created)', async () => {
      const err = Object.assign(new Error('OfferManager not supported'), {
        name: 'CapabilityNotSupportedException',
      });
      integrations.getCapabilityAdapter.mockRejectedValueOnce(err);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toThrow('OfferManager not supported');

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('throws UnprocessableEntityException when the adapter lacks createOffer (no batch row created)', async () => {
      integrations.getCapabilityAdapter.mockResolvedValueOnce(adapterWith(undefined));

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(UnprocessableEntityException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });
  });

  describe('multi-variant expansion (#824)', () => {
    it('expands a multi-variant product into one offer per variant with per-variant master stock', async () => {
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P', ean: '222' }),
        variant({ id: 'v-c', productId: 'P', ean: '333' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-a', totalAvailable: 10, locationCount: 1, positionCount: 1, availableToPromise: 10 },
        { productVariantId: 'v-b', totalAvailable: 5, locationCount: 1, positionCount: 1, availableToPromise: 5 },
        { productVariantId: 'v-c', totalAvailable: 0, locationCount: 1, positionCount: 1, availableToPromise: 0 },
      ]);

      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      expect(inventoryQuery.getAvailabilityByVariantIds).toHaveBeenCalledWith(['v-a', 'v-b', 'v-c']);
      expect(bulkBatchRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ totalCount: 3 })
      );
      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(3);
      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0])).toEqual([
        expect.objectContaining({ internalVariantId: 'v-a', stock: 10 }),
        expect.objectContaining({ internalVariantId: 'v-b', stock: 5 }),
        // v-c has 0 master stock → master is authoritative, lists as 0 (no
        // phantom backfill to the operator's bulk quantity of 7).
        expect.objectContaining({ internalVariantId: 'v-c', stock: 0 }),
      ]);
      expect(result.jobIds).toEqual(['job-v-a', 'job-v-b', 'job-v-c']);
    });

    it('expands each selected product once when two variants of the same product are submitted', async () => {
      products.getVariant.mockImplementation((id: string) =>
        Promise.resolve(variant({ id, productId: 'P', ean: id }))
      );
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P', ean: '222' }),
        variant({ id: 'v-c', productId: 'P', ean: '333' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-a', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
        { productVariantId: 'v-b', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
        { productVariantId: 'v-c', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a', 'v-b'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      // 3 distinct variants, not 6 — the second selected id is already covered.
      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(3);
      expect(products.getVariantsByProductId).toHaveBeenCalledTimes(1);
      expect(bulkBatchRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ totalCount: 3 })
      );
    });

    it('leaves a single-variant product unchanged and issues no inventory query', async () => {
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 9, publishImmediately: false },
      });

      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(1);
      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'v-a',
        stock: 9,
      });
      expect(inventoryQuery.getAvailabilityByVariantIds).not.toHaveBeenCalled();
      expect(bulkBatchRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ totalCount: 1 })
      );
    });

    it('skips sibling variants without a barcode (cannot link to a catalog product)', async () => {
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P' }), // no ean/gtin → skipped
        variant({ id: 'v-c', productId: 'P', gtin: '333' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-a', totalAvailable: 4, locationCount: 1, positionCount: 1, availableToPromise: 4 },
        { productVariantId: 'v-c', totalAvailable: 2, locationCount: 1, positionCount: 1, availableToPromise: 2 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(2);
      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual([
        'v-a',
        'v-c',
      ]);
      expect(inventoryQuery.getAvailabilityByVariantIds).toHaveBeenCalledWith(['v-a', 'v-c']);
    });

    it('skips a stale sibling variant deleted at the master (#1689)', async () => {
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P', ean: '222', isStale: true, staleAt: new Date() }),
        variant({ id: 'v-c', productId: 'P', gtin: '333' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-a', totalAvailable: 4, locationCount: 1, positionCount: 1, availableToPromise: 4 },
        { productVariantId: 'v-c', totalAvailable: 2, locationCount: 1, positionCount: 1, availableToPromise: 2 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual([
        'v-a',
        'v-c',
      ]);
    });

    it('skips a stale directly-selected variant entirely — zero jobs, empty-submission guard fires', async () => {
      products.getVariant.mockResolvedValue(
        variant({ id: 'v-a', productId: 'P', ean: '111', isStale: true, staleAt: new Date() })
      );
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111', isStale: true, staleAt: new Date() }),
      ]);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a'],
          sharedConfig: { stock: 7, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(EmptyBulkSubmissionException);

      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('still lists the selected variant when the product variant list omits it (defensive)', async () => {
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      // Inconsistent: siblings do not include the selected v-a.
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-b', productId: 'P', ean: '222' }),
        variant({ id: 'v-c', productId: 'P', ean: '333' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-b', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
        { productVariantId: 'v-c', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
        { productVariantId: 'v-a', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      const enqueuedIds = enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId);
      expect(enqueuedIds).toContain('v-a');
      expect(enqueuedIds).toHaveLength(3);
    });

    it('keeps the FE-resolved productCardId for the selected variant but drops it for siblings', async () => {
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P', ean: '222' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-a', totalAvailable: 3, locationCount: 1, positionCount: 1, availableToPromise: 3 },
        { productVariantId: 'v-b', totalAvailable: 3, locationCount: 1, positionCount: 1, availableToPromise: 3 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: {
          stock: 7,
          publishImmediately: false,
          overrides: { categoryId: 'cat-1', productCardId: 'card-shared' },
        },
      });

      // Selected variant keeps the wizard-resolved card.
      expect(enqueueService.enqueueCreation.mock.calls[0][0].overrides).toEqual({
        categoryId: 'cat-1',
        productCardId: 'card-shared',
      });
      // Sibling self-links by its own barcode → no inherited card, other overrides survive.
      expect(enqueueService.enqueueCreation.mock.calls[1][0].overrides).toEqual({
        categoryId: 'cat-1',
      });
    });
  });

  describe('per-variant configuration (#1741)', () => {
    // A multi-variant product P with three siblings; helper to wire the mocks.
    const wireMultiVariant = (
      siblings: Array<Partial<ProductVariant> & Pick<ProductVariant, 'id'>>,
      availability: Array<{ productVariantId: string; totalAvailable: number }>
    ): void => {
      const built = siblings.map((s) => variant({ productId: 'P', ...s }));
      products.getVariant.mockImplementation((id: string) =>
        Promise.resolve(built.find((v) => v.id === id) ?? built[0])
      );
      products.getVariantsByProductId.mockResolvedValue(built);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue(
        availability.map((a) => ({ ...a, locationCount: 1, positionCount: 1, availableToPromise: a.totalAvailable }))
      );
    };

    it('layers scalars 3-way: variant wins over family over base, and false is preserved', async () => {
      // Two passthrough (unknown → single-offer) variants so selectedId === variantId.
      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a', 'ol_variant_b'],
        sharedConfig: { stock: 5, publishImmediately: true, price: { amount: 10, currency: 'PLN' } },
        perProductOverrides: {
          ol_variant_a: { publishImmediately: true, price: { amount: 20, currency: 'PLN' } },
          ol_variant_b: { publishImmediately: true, price: { amount: 20, currency: 'PLN' } },
        },
        perVariantOverrides: {
          // Variant layer wins: publish:false beats family/base true (false is
          // preserved, not treated as "absent"); price 30 beats 20/10.
          ol_variant_a: { publishImmediately: false, price: { amount: 30, currency: 'PLN' }, stock: 8 },
        },
      });

      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        publishImmediately: false,
        price: { amount: 30, currency: 'PLN' },
        stock: 8,
      });
      // b has no per-variant entry → family layer wins over base.
      expect(enqueueService.enqueueCreation.mock.calls[1][0]).toMatchObject({
        internalVariantId: 'ol_variant_b',
        publishImmediately: true,
        price: { amount: 20, currency: 'PLN' },
        stock: 5,
      });
    });

    it('excludes a sibling and totalCount reflects the post-exclusion fan-out', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b', ean: '222' },
          { id: 'ol_variant_c', ean: '333' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 3 },
          { productVariantId: 'ol_variant_c', totalAvailable: 3 },
        ]
      );

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 7, publishImmediately: false },
        excludedVariantIds: ['ol_variant_b'],
      });

      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual([
        'ol_variant_a',
        'ol_variant_c',
      ]);
      expect(bulkBatchRepo.create).toHaveBeenCalledWith(expect.objectContaining({ totalCount: 2 }));
    });

    it('never resurrects an excluded seed/primary variant', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b', ean: '222' },
          { id: 'ol_variant_c', ean: '333' },
        ],
        [
          { productVariantId: 'ol_variant_b', totalAvailable: 1 },
          { productVariantId: 'ol_variant_c', totalAvailable: 1 },
        ]
      );

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 7, publishImmediately: false },
        excludedVariantIds: ['ol_variant_a'],
      });

      const ids = enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId);
      expect(ids).toEqual(['ol_variant_b', 'ol_variant_c']);
      expect(ids).not.toContain('ol_variant_a');
    });

    it('keeps a barcode-less sibling rescued by an override EAN', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b' }, // no ean/gtin
          { id: 'ol_variant_c', ean: '333' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 2 },
          { productVariantId: 'ol_variant_b', totalAvailable: 2 },
          { productVariantId: 'ol_variant_c', totalAvailable: 2 },
        ]
      );

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 7, publishImmediately: false },
        perVariantOverrides: {
          ol_variant_b: { overrides: { ean: '5901234123457' } },
        },
      });

      const ids = enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId);
      expect(ids).toEqual(['ol_variant_a', 'ol_variant_b', 'ol_variant_c']);
    });

    it('drops a sibling whose master barcode was cleared with an empty override EAN (#4036)', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b', ean: '222' }, // has a master barcode, operator cleared it
          { id: 'ol_variant_c', ean: '333' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 2 },
          { productVariantId: 'ol_variant_b', totalAvailable: 2 },
          { productVariantId: 'ol_variant_c', totalAvailable: 2 },
        ]
      );

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 7, publishImmediately: false },
        perVariantOverrides: {
          ol_variant_b: { overrides: { ean: '' } },
        },
      });

      // The master EAN must not count as a barcode once the operator cleared it,
      // otherwise the sibling is kept and smart-linked by the removed value.
      const ids = enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId);
      expect(ids).toEqual(['ol_variant_a', 'ol_variant_c']);
    });

    it('keeps an explicit per-variant productCardId through clearProductCard', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b', ean: '222' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 3 },
          { productVariantId: 'ol_variant_b', totalAvailable: 3 },
        ]
      );

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: {
          stock: 7,
          publishImmediately: false,
          overrides: { categoryId: 'cat-1', productCardId: 'card-shared' },
        },
        perVariantOverrides: {
          // Operator picked a specific card for the sibling (multi-match pick) -
          // it must survive the clearProductCard strip.
          ol_variant_b: { overrides: { productCardId: 'card-b-explicit' } },
        },
      });

      // selected keeps shared card; sibling keeps its explicit card (not stripped).
      expect(enqueueService.enqueueCreation.mock.calls[0][0].overrides).toEqual({
        categoryId: 'cat-1',
        productCardId: 'card-shared',
      });
      expect(enqueueService.enqueueCreation.mock.calls[1][0].overrides).toEqual({
        categoryId: 'cat-1',
        productCardId: 'card-b-explicit',
      });
    });

    it('excludes a sibling whose availability is unknown rather than listing it at a guess (#2323)', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b', ean: '222' },
        ],
        // `getAvailabilityByVariantIds` zero-fills every id it can answer for,
        // so an absent entry means "OL does not know" — never "no stock". The
        // pre-#2323 `?? 0` turned that into a permanently-draft 0-stock offer
        // the operator never asked for.
        [{ productVariantId: 'ol_variant_a', totalAvailable: 9 }]
      );

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(1);
      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        stock: 9,
      });
    });

    it('forces publishImmediately false for a 0-stock sibling (draft), true for in-stock (#1741)', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b', ean: '222' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 4 },
          { productVariantId: 'ol_variant_b', totalAvailable: 0 },
        ]
      );

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 7, publishImmediately: true },
      });

      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        stock: 4,
        publishImmediately: true,
      });
      // 0-stock sibling cannot be activated → forced to draft.
      expect(enqueueService.enqueueCreation.mock.calls[1][0]).toMatchObject({
        internalVariantId: 'ol_variant_b',
        stock: 0,
        publishImmediately: false,
      });
    });

    it('throws EmptyBulkSubmissionException (no batch row) when every variant is excluded', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '111' },
          { id: 'ol_variant_b', ean: '222' },
          { id: 'ol_variant_c', ean: '333' },
        ],
        []
      );

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 7, publishImmediately: false },
          excludedVariantIds: ['ol_variant_a', 'ol_variant_b', 'ol_variant_c'],
        })
      ).rejects.toBeInstanceOf(EmptyBulkSubmissionException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('rejects an effective EAN with an invalid GS1 check digit', async () => {
      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false },
          // Passthrough variant (unknown) + a 13-digit override EAN with a bad
          // check digit (…457 is valid, …458 is not).
          perVariantOverrides: { ol_variant_a: { overrides: { ean: '5901234123458' } } },
        })
      ).rejects.toBeInstanceOf(InvalidEanException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('excludes a job with a checksum-invalid EAN but submits the rest of the batch (#3492)', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '5901234123457' },
          { id: 'ol_variant_b', ean: '5901234123458' }, // bad check digit
          { id: 'ol_variant_c', ean: '5900000000008' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 1 },
          { productVariantId: 'ol_variant_b', totalAvailable: 1 },
          { productVariantId: 'ol_variant_c', totalAvailable: 1 },
        ]
      );

      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: false },
      });

      expect(bulkBatchRepo.create).toHaveBeenCalled();
      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual([
        'ol_variant_a',
        'ol_variant_c',
      ]);
      expect(result.skippedInvalidEanCount).toBe(1);
    });

    it('submits a checksum-invalid EAN unchanged when eanOverrideAcknowledged is true (#3492)', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '5901234123457' },
          { id: 'ol_variant_b', ean: '5901234123458' },
          { id: 'ol_variant_c', ean: '5900000000008' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 1 },
          { productVariantId: 'ol_variant_b', totalAvailable: 1 },
          { productVariantId: 'ol_variant_c', totalAvailable: 1 },
        ]
      );

      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: false },
        perVariantOverrides: {
          ol_variant_b: { overrides: { eanOverrideAcknowledged: true } },
        },
      });

      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual([
        'ol_variant_a',
        'ol_variant_b',
        'ol_variant_c',
      ]);
      expect(result.skippedInvalidEanCount).toBe(0);
      // Control-plane only - never leaks into what would become CreateOfferCommand.overrides.
      const bJob = enqueueService.enqueueCreation.mock.calls.find(
        (c) => c[0].internalVariantId === 'ol_variant_b'
      );
      expect(bJob?.[0].overrides?.eanOverrideAcknowledged).toBeUndefined();
    });

    it('still throws InvalidEanException when the checksum-invalid exclusion empties the whole batch (#3492)', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '5901234123458' },
          { id: 'ol_variant_b', ean: '5901234123458' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 1 },
          { productVariantId: 'ol_variant_b', totalAvailable: 1 },
        ]
      );

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(InvalidEanException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('rejects two included variants that resolve to the same effective EAN', async () => {
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '5901234123457' },
          { id: 'ol_variant_b', ean: '5901234123457' }, // duplicate barcode
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 1 },
          { productVariantId: 'ol_variant_b', totalAvailable: 1 },
        ]
      );

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(DuplicateBatchEanException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });

    it('collides zero-padded GTIN identities (05901234123457 === 5901234123457) as a duplicate EAN', async () => {
      // The 13-digit and its GTIN-14 zero-padded form are the SAME GS1 identity;
      // enforceIdentifierRules normalises both to 14 digits and must reject them
      // as a duplicate (they would otherwise collapse onto one catalog card).
      wireMultiVariant(
        [
          { id: 'ol_variant_a', ean: '5901234123457' },
          { id: 'ol_variant_b', ean: '05901234123457' },
        ],
        [
          { productVariantId: 'ol_variant_a', totalAvailable: 1 },
          { productVariantId: 'ol_variant_b', totalAvailable: 1 },
        ]
      );

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(DuplicateBatchEanException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });

    it('rejects a fan-out that exceeds the expanded-offer ceiling (no batch row)', async () => {
      // A single multi-variant product whose sibling count exceeds the 1000
      // ceiling — the guard fires during expansion, before any persistence.
      const siblings = Array.from({ length: 1001 }, (_, i) => ({
        id: `ol_variant_${i.toString(16)}`,
        // Truthy non-GTIN-length barcode so no sibling is dropped and the
        // GS1 checksum gate is skipped (ceiling throws first anyway).
        ean: `BC-${i}`,
      }));
      wireMultiVariant(siblings, []);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_0'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(ExpandedOfferCeilingExceededException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('strips categoryId from a per-variant override for a parent-child destination (WooCommerce-like, #1924)', async () => {
      integrations.getAdapter.mockResolvedValue(adapterResolutionWith('parent-child'));

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: false },
        perVariantOverrides: {
          ol_variant_a: { overrides: { categoryId: 'cat-x', title: 'Variant title' } },
        },
      });

      const overrides = enqueueService.enqueueCreation.mock.calls[0][0].overrides;
      expect(overrides).toEqual({ title: 'Variant title' });
      expect(overrides).not.toHaveProperty('categoryId');
    });

    it('strips categoryId from a per-variant override when the adapter declares nothing (locked default, #1924)', async () => {
      integrations.getAdapter.mockResolvedValue(adapterResolutionWith());

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: false },
        perVariantOverrides: {
          ol_variant_a: { overrides: { categoryId: 'cat-x', title: 'Variant title' } },
        },
      });

      const overrides = enqueueService.enqueueCreation.mock.calls[0][0].overrides;
      expect(overrides).not.toHaveProperty('categoryId');
    });

    it('keeps a per-variant categoryId for a catalog-implicit destination (Allegro-like, #1924)', async () => {
      integrations.getAdapter.mockResolvedValue(adapterResolutionWith('catalog-implicit'));

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: false },
        perVariantOverrides: {
          ol_variant_a: { overrides: { categoryId: 'cat-x', title: 'Variant title' } },
        },
      });

      const overrides = enqueueService.enqueueCreation.mock.calls[0][0].overrides;
      expect(overrides).toEqual({ categoryId: 'cat-x', title: 'Variant title' });
    });

    it('keeps a per-variant categoryId for an explicit-group destination (Erli-like, #1924)', async () => {
      integrations.getAdapter.mockResolvedValue(adapterResolutionWith('explicit-group'));

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: false },
        perVariantOverrides: {
          ol_variant_a: { overrides: { categoryId: 'cat-x', title: 'Variant title' } },
        },
      });

      const overrides = enqueueService.enqueueCreation.mock.calls[0][0].overrides;
      expect(overrides).toEqual({ categoryId: 'cat-x', title: 'Variant title' });
    });

    it('rejects a per-variant override whose price currency diverges from the batch currency', async () => {
      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false, price: { amount: 10, currency: 'PLN' } },
          perVariantOverrides: {
            ol_variant_a: { price: { amount: 5, currency: 'EUR' } },
          },
        })
      ).rejects.toBeInstanceOf(CurrencyMismatchException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });

    it('rejects an override-map key that is not a valid internal variant id', async () => {
      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false },
          perVariantOverrides: { 'not-a-variant': { stock: 1 } },
        })
      ).rejects.toBeInstanceOf(InvalidOverrideKeyException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });

    it('rejects a prototype-pollution (__proto__) own key in an override map', async () => {
      // JSON.parse creates an OWN "__proto__" property (unlike an object literal),
      // which Object.keys enumerates and the shape guard rejects.
      const polluted = JSON.parse('{"__proto__": {"stock": 1}}') as Record<
        string,
        { stock?: number }
      >;

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false },
          perVariantOverrides: polluted,
        })
      ).rejects.toBeInstanceOf(InvalidOverrideKeyException);
    });

    it('rejects a malformed excludedVariantIds entry', async () => {
      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: false },
          excludedVariantIds: ['bad-id'],
        })
      ).rejects.toBeInstanceOf(InvalidOverrideKeyException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });
    describe('sibling with no inventory position (#3851)', () => {
      const wireFamily = (
        rows: Array<{ id: string; positionCount: number; atp: number }>
      ): void => {
        const built = rows.map((r, i) =>
          variant({ id: r.id, productId: 'P', ean: String(111 * (i + 1)) })
        );
        products.getVariant.mockResolvedValue(built[0]);
        products.getVariantsByProductId.mockResolvedValue(built);
        inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue(
          rows.map((r) => ({
            productVariantId: r.id,
            totalAvailable: r.atp,
            locationCount: r.positionCount,
            positionCount: r.positionCount,
            availableToPromise: r.atp,
          }))
        );
      };

      it('should leave out an unpositioned sibling and list the rest', async () => {
        wireFamily([
          { id: 'v-a', positionCount: 1, atp: 10 },
          { id: 'v-b', positionCount: 0, atp: 0 },
        ]);

        const result = await service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a'],
          sharedConfig: { stock: 7, publishImmediately: false },
        });

        expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(1);
        expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
          internalVariantId: 'v-a',
          stock: 10,
        });
        expect(result.skippedAvailabilityUnknownCount).toBe(1);
      });

      it('should still list a positioned sibling reporting 0 at 0', async () => {
        wireFamily([
          { id: 'v-a', positionCount: 1, atp: 3 },
          { id: 'v-b', positionCount: 1, atp: 0 },
        ]);

        const result = await service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a'],
          sharedConfig: { stock: 7, publishImmediately: false },
        });

        expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(2);
        expect(enqueueService.enqueueCreation.mock.calls[1][0]).toMatchObject({
          internalVariantId: 'v-b',
          stock: 0,
        });
        expect(result.skippedAvailabilityUnknownCount).toBe(0);
      });

      it('should name an unsynced stock when every sibling lacks a position', async () => {
        wireFamily([
          { id: 'v-a', positionCount: 0, atp: 0 },
          { id: 'v-b', positionCount: 0, atp: 0 },
        ]);

        await expect(
          service.submit({
            connectionId,
            initiatedBy,
            productIds: ['v-a'],
            sharedConfig: { stock: 7, publishImmediately: false },
          })
        ).rejects.toBeInstanceOf(MasterStockNotSyncedException);
      });
    });
  });

  describe('single-variant stock taken from master (#3851)', () => {
    /** Two simple products, each its own single-variant family. */
    const wireSimpleProducts = (
      availability: Array<{
        productVariantId: string;
        totalAvailable: number;
        locationCount: number;
        positionCount: number;
        availableToPromise: number | null;
      }>
    ): void => {
      const built = [
        variant({ id: 'ol_variant_a', productId: 'P-a', ean: '5901234123457' }),
        variant({ id: 'ol_variant_b', productId: 'P-b', ean: '5901234123464' }),
      ];
      products.getVariant.mockImplementation((id: string) =>
        Promise.resolve(built.find((v) => v.id === id) ?? null)
      );
      products.getVariantsByProductId.mockImplementation((productId: string) =>
        Promise.resolve(built.filter((v) => v.productId === productId))
      );
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue(availability);
    };

    it('should leave out a single-variant offer whose master stock has no inventory position', async () => {
      wireSimpleProducts([
        { productVariantId: 'ol_variant_a', totalAvailable: 0, locationCount: 0, positionCount: 0, availableToPromise: 0 },
        { productVariantId: 'ol_variant_b', totalAvailable: 4, locationCount: 1, positionCount: 1, availableToPromise: 4 },
      ]);

      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a', 'ol_variant_b'],
        sharedConfig: { stock: 1, publishImmediately: true },
        perVariantOverrides: {
          ol_variant_a: { stock: 0, stockFromMaster: true },
          ol_variant_b: { stock: 4, stockFromMaster: true },
        },
      });

      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(1);
      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_b',
        stock: 4,
      });
      expect(result.skippedAvailabilityUnknownCount).toBe(1);
    });

    it('should list a single-variant offer whose master stock sits in a pooled position', async () => {
      wireSimpleProducts([
        { productVariantId: 'ol_variant_a', totalAvailable: 11, locationCount: 0, positionCount: 1, availableToPromise: 11 },
        { productVariantId: 'ol_variant_b', totalAvailable: 4, locationCount: 1, positionCount: 1, availableToPromise: 4 },
      ]);

      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a', 'ol_variant_b'],
        sharedConfig: { stock: 1, publishImmediately: true },
        perVariantOverrides: {
          ol_variant_a: { stock: 11, stockFromMaster: true },
          ol_variant_b: { stock: 4, stockFromMaster: true },
        },
      });

      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(2);
      expect(result.skippedAvailabilityUnknownCount).toBe(0);
    });

    it('should leave out a single-variant offer whose availability is unresolved', async () => {
      wireSimpleProducts([
        { productVariantId: 'ol_variant_a', totalAvailable: 6, locationCount: 1, positionCount: 1, availableToPromise: null },
        { productVariantId: 'ol_variant_b', totalAvailable: 4, locationCount: 1, positionCount: 1, availableToPromise: 4 },
      ]);

      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a', 'ol_variant_b'],
        sharedConfig: { stock: 1, publishImmediately: true },
        perVariantOverrides: {
          ol_variant_a: { stock: 6, stockFromMaster: true },
          ol_variant_b: { stock: 4, stockFromMaster: true },
        },
      });

      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(1);
      expect(result.skippedAvailabilityUnknownCount).toBe(1);
    });

    it('should keep a known zero master stock, which lists the offer as a draft', async () => {
      wireSimpleProducts([
        { productVariantId: 'ol_variant_a', totalAvailable: 0, locationCount: 1, positionCount: 1, availableToPromise: 0 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: true },
        perVariantOverrides: { ol_variant_a: { stock: 0, stockFromMaster: true } },
      });

      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        stock: 0,
        publishImmediately: false,
      });
    });

    it('should list an operator stock without consulting master inventory', async () => {
      wireSimpleProducts([]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['ol_variant_a'],
        sharedConfig: { stock: 1, publishImmediately: true },
        perVariantOverrides: { ol_variant_a: { stock: 3 } },
      });

      expect(inventoryQuery.getAvailabilityByVariantIds).not.toHaveBeenCalled();
      expect(enqueueService.enqueueCreation.mock.calls[0][0]).toMatchObject({
        internalVariantId: 'ol_variant_a',
        stock: 3,
      });
    });

    it('should name an unsynced stock, not a transient failure, when nothing is left to list', async () => {
      wireSimpleProducts([
        { productVariantId: 'ol_variant_a', totalAvailable: 0, locationCount: 0, positionCount: 0, availableToPromise: 0 },
      ]);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: true },
          perVariantOverrides: { ol_variant_a: { stock: 0, stockFromMaster: true } },
        })
      ).rejects.toBeInstanceOf(MasterStockNotSyncedException);
      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });

    it('should report a transient read failure, not an unsynced stock, when only some excluded offers lack a position', async () => {
      wireSimpleProducts([
        { productVariantId: 'ol_variant_a', totalAvailable: 0, locationCount: 0, positionCount: 0, availableToPromise: 0 },
        { productVariantId: 'ol_variant_b', totalAvailable: 2, locationCount: 1, positionCount: 1, availableToPromise: null },
      ]);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a', 'ol_variant_b'],
          sharedConfig: { stock: 1, publishImmediately: true },
          perVariantOverrides: {
            ol_variant_a: { stock: 0, stockFromMaster: true },
            ol_variant_b: { stock: 2, stockFromMaster: true },
          },
        })
      ).rejects.toBeInstanceOf(AvailabilityUnknownError);
    });

    it('should keep reporting a transient read failure when no excluded offer lacks a position', async () => {
      wireSimpleProducts([
        { productVariantId: 'ol_variant_a', totalAvailable: 2, locationCount: 1, positionCount: 1, availableToPromise: null },
      ]);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_a'],
          sharedConfig: { stock: 1, publishImmediately: true },
          perVariantOverrides: { ol_variant_a: { stock: 2, stockFromMaster: true } },
        })
      ).rejects.toBeInstanceOf(AvailabilityUnknownError);
    });
  });

  describe('grouping strategy + re-list + orphan cleanup (#1741 review)', () => {
    it('keeps barcode-less siblings for an explicit-grouping (non-catalog) destination', async () => {
      // Erli-like adapter: OfferCreator but NOT a CatalogProductReader → groups
      // via its own command field, so a barcode-less sibling must not be dropped.
      integrations.getCapabilityAdapter.mockResolvedValue(
        adapterWith(jest.fn(), { catalogReader: false })
      );
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P' }), // no barcode — kept for Erli
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-a', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
        { productVariantId: 'v-b', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual([
        'v-a',
        'v-b',
      ]);
    });

    it.each([
      ['explicit-group' as const, ['v-a', 'v-b']],
      ['catalog-implicit' as const, ['v-a']],
      [undefined, ['v-a']],
    ])('decides on barcode-less siblings of a catalog reader that declares %s', async (model, listed) => {
      integrations.getAdapter.mockResolvedValue(adapterResolutionWith(model));
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-a', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
        { productVariantId: 'v-b', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
      ]);

      await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual(listed);
    });

    it('skips a variant that already has an active offer mapping on the connection and reports the skipped count (#1933)', async () => {
      products.getVariant.mockResolvedValue(variant({ id: 'v-a', productId: 'P', ean: '111' }));
      products.getVariantsByProductId.mockResolvedValue([
        variant({ id: 'v-a', productId: 'P', ean: '111' }),
        variant({ id: 'v-b', productId: 'P', ean: '222' }),
      ]);
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'v-b', totalAvailable: 1, locationCount: 1, positionCount: 1, availableToPromise: 1 },
      ]);
      // v-a already listed → skipped; only v-b enqueues.
      offerMappings.countByConnectionAndVariants.mockResolvedValue(new Map([['v-a', 1]]));

      const result = await service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 7, publishImmediately: false },
      });

      expect(enqueueService.enqueueCreation.mock.calls.map((c) => c[0].internalVariantId)).toEqual([
        'v-b',
      ]);
      expect(bulkBatchRepo.create).toHaveBeenCalledWith(expect.objectContaining({ totalCount: 1 }));
      // #1933: the caller (and, up the stack, the FE toast) must be able to
      // tell "1 requested, 1 delivered" apart from "2 requested, 1 delivered".
      expect(result.skippedAlreadyListedCount).toBe(1);
    });

    it('throws AllVariantsAlreadyListedException (not EmptyBulkSubmissionException) when every variant is already listed (#1933)', async () => {
      offerMappings.countByConnectionAndVariants.mockResolvedValue(new Map([['v-a', 2]]));

      const submitPromise = service.submit({
        connectionId,
        initiatedBy,
        productIds: ['v-a'],
        sharedConfig: { stock: 1, publishImmediately: false },
      });

      // A real selection that's entirely a duplicate of what's already listed
      // is NOT the same failure as an empty/unresolvable submission (#1933) —
      // reusing EmptyBulkSubmissionException here is exactly the bug: it tells
      // the operator "you selected nothing" right after they confirmed the
      // #1837 duplicate-guard modal on a real selection.
      await expect(submitPromise).rejects.toBeInstanceOf(AllVariantsAlreadyListedException);
      await expect(submitPromise).rejects.not.toBeInstanceOf(EmptyBulkSubmissionException);
      await expect(submitPromise).rejects.toMatchObject({ skippedCount: 1 });

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });

    it('still throws EmptyBulkSubmissionException when expansion itself yields no jobs (nothing already-listed involved)', async () => {
      // Every submitted id is excluded before the already-listed filter ever
      // runs → expandedJobs.length === 0 → the ORIGINAL empty-submission
      // contract must be preserved (#1933 must not widen this path).
      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['ol_variant_abc123'],
          excludedVariantIds: ['ol_variant_abc123'],
          sharedConfig: { stock: 1, publishImmediately: false },
        })
      ).rejects.toBeInstanceOf(EmptyBulkSubmissionException);

      expect(bulkBatchRepo.create).not.toHaveBeenCalled();
    });

    it('deletes the orphaned pre-created record when an enqueue fails mid-fan-out (#6)', async () => {
      enqueueService.enqueueCreation
        .mockResolvedValueOnce({
          jobId: 'job-1',
          offerCreationRecord: { id: 'record-1' } as unknown as OfferCreationRecord,
        })
        .mockRejectedValueOnce(new Error('stream down'));
      // Batch has two persisted records: the enqueued one + the orphan whose
      // stream write threw after its record was persisted.
      offerCreationRecords.findByBulkBatchId.mockResolvedValue([
        { id: 'record-1' } as unknown as OfferCreationRecord,
        { id: 'record-2-orphan' } as unknown as OfferCreationRecord,
      ]);

      await expect(
        service.submit({
          connectionId,
          initiatedBy,
          productIds: ['v-a', 'v-b'],
          sharedConfig: { stock: 5, publishImmediately: false },
        })
      ).rejects.toThrow('stream down');

      // Only the orphan (not the enqueued record) is deleted.
      expect(offerCreationRecords.deleteById).toHaveBeenCalledWith('record-2-orphan');
      expect(offerCreationRecords.deleteById).not.toHaveBeenCalledWith('record-1');
      expect(bulkBatchRepo.updateTotalCount).toHaveBeenCalledWith('batch-1', 1);
    });
  });

  describe('submit with an idempotency key', () => {
    const keyedInput = {
      connectionId,
      initiatedBy,
      productIds: ['v-a', 'v-b'],
      sharedConfig: { stock: 5, publishImmediately: false },
      idempotencyKey: 'key-1',
    };

    it('should persist the key with the batch before enqueueing anything', async () => {
      const order: string[] = [];
      bulkBatchRepo.create.mockImplementation(() => {
        order.push('create');
        return Promise.resolve(makeBatch());
      });
      enqueueService.enqueueCreation.mockImplementation(
        (input: { internalVariantId: string }) => {
          order.push('enqueue');
          return Promise.resolve({
            jobId: `job-${input.internalVariantId}`,
            offerCreationRecord: { id: `record-${input.internalVariantId}` } as OfferCreationRecord,
          });
        }
      );

      const result = await service.submit(keyedInput);

      expect(bulkBatchRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId, idempotencyKey: 'key-1' })
      );
      expect(order).toEqual(['create', 'enqueue', 'enqueue']);
      expect(result.deduplicated).toBeUndefined();
      expect(result.jobIds).toEqual(['job-v-a', 'job-v-b']);
    });

    it('should return the same batch and enqueue jobs only once when the same key is submitted twice', async () => {
      const first = await service.submit(keyedInput);
      // The second call now finds the batch the first one persisted.
      bulkBatchRepo.findByIdempotencyKey.mockResolvedValue(makeBatch({ id: first.batchId }));

      const second = await service.submit(keyedInput);

      expect(second.batchId).toBe(first.batchId);
      expect(second).toEqual({
        batchId: first.batchId,
        jobIds: [],
        skippedAlreadyListedCount: 0,
        skippedAvailabilityUnknownCount: 0,
        skippedInvalidEanCount: 0,
        deduplicated: true,
      });
      expect(bulkBatchRepo.create).toHaveBeenCalledTimes(1);
      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(2);
      expect(bulkBatchRepo.findByIdempotencyKey).toHaveBeenCalledWith(connectionId, 'key-1');
    });

    it('should answer a replay before touching the adapter', async () => {
      bulkBatchRepo.findByIdempotencyKey.mockResolvedValue(makeBatch({ id: 'batch-earlier' }));

      const result = await service.submit(keyedInput);

      expect(result.batchId).toBe('batch-earlier');
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(bulkBatchRepo.updateStatus).not.toHaveBeenCalled();
    });

    it('should return the winning batch and enqueue nothing when it loses the insert race', async () => {
      // Both racers passed the replay check; this one's insert hit the index.
      bulkBatchRepo.findByIdempotencyKey
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(makeBatch({ id: 'batch-winner' }));
      bulkBatchRepo.create.mockRejectedValue(
        new DuplicateBulkBatchIdempotencyKeyError(connectionId, 'key-1')
      );

      const result = await service.submit(keyedInput);

      expect(result).toEqual({
        batchId: 'batch-winner',
        jobIds: [],
        skippedAlreadyListedCount: 0,
        skippedAvailabilityUnknownCount: 0,
        skippedInvalidEanCount: 0,
        deduplicated: true,
      });
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
      expect(bulkBatchRepo.updateStatus).not.toHaveBeenCalled();
    });

    it('should rethrow the duplicate error when the winner released its key before it could be read', async () => {
      bulkBatchRepo.findByIdempotencyKey.mockResolvedValue(null);
      bulkBatchRepo.create.mockRejectedValue(
        new DuplicateBulkBatchIdempotencyKeyError(connectionId, 'key-1')
      );

      await expect(service.submit(keyedInput)).rejects.toBeInstanceOf(
        DuplicateBulkBatchIdempotencyKeyError
      );
      expect(enqueueService.enqueueCreation).not.toHaveBeenCalled();
    });

    it('should release the key when nothing reached the stream so a retry runs for real', async () => {
      enqueueService.enqueueCreation.mockRejectedValueOnce(new Error('Redis down'));

      await expect(service.submit(keyedInput)).rejects.toThrow('Redis down');

      expect(bulkBatchRepo.updateStatus).toHaveBeenCalledWith('batch-1', 'failed');
      expect(bulkBatchRepo.clearIdempotencyKey).toHaveBeenCalledWith('batch-1');
    });

    it('should keep the key when some jobs already reached the stream', async () => {
      enqueueService.enqueueCreation
        .mockResolvedValueOnce({
          jobId: 'job-v-a',
          offerCreationRecord: { id: 'record-v-a' } as OfferCreationRecord,
        })
        .mockRejectedValueOnce(new Error('stream down'));

      await expect(service.submit(keyedInput)).rejects.toThrow('stream down');

      expect(bulkBatchRepo.clearIdempotencyKey).not.toHaveBeenCalled();
    });

    it('should keep the pre-key behaviour when no key is given', async () => {
      const unkeyed = {
        connectionId,
        initiatedBy,
        productIds: ['v-a', 'v-b'],
        sharedConfig: { stock: 5, publishImmediately: false },
      };

      await service.submit(unkeyed);
      await service.submit(unkeyed);

      expect(bulkBatchRepo.findByIdempotencyKey).not.toHaveBeenCalled();
      expect(bulkBatchRepo.create).toHaveBeenCalledTimes(2);
      expect(bulkBatchRepo.create.mock.calls[0][0]).not.toHaveProperty('idempotencyKey');
      expect(enqueueService.enqueueCreation).toHaveBeenCalledTimes(4);
    });
  });

  describe('getBatch', () => {
    it('returns null when the batch id is unknown', async () => {
      bulkBatchRepo.findById.mockResolvedValue(null);

      const result = await service.getBatch('missing');

      expect(result).toBeNull();
      expect(offerCreationRecords.findByBulkBatchId).not.toHaveBeenCalled();
    });

    it('returns batch + per-product records when found', async () => {
      const batch = makeBatch();
      bulkBatchRepo.findById.mockResolvedValue(batch);
      const records = [
        { id: 'r-1', internalVariantId: 'v-a' } as unknown as OfferCreationRecord,
      ];
      offerCreationRecords.findByBulkBatchId.mockResolvedValue(records);

      const result = await service.getBatch('batch-1');

      expect(result).toEqual({ batch, records, productIdByVariantId: {} });
      expect(offerCreationRecords.findByBulkBatchId).toHaveBeenCalledWith('batch-1');
    });

    it('resolves each record variant to its owning product in one batched lookup (#2234)', async () => {
      bulkBatchRepo.findById.mockResolvedValue(makeBatch());
      offerCreationRecords.findByBulkBatchId.mockResolvedValue([
        { id: 'r-1', internalVariantId: 'v-a' } as unknown as OfferCreationRecord,
        { id: 'r-2', internalVariantId: 'v-b' } as unknown as OfferCreationRecord,
        // Same variant twice: the lookup must be deduped.
        { id: 'r-3', internalVariantId: 'v-a' } as unknown as OfferCreationRecord,
      ]);
      products.getVariantsByIds.mockResolvedValue([
        { id: 'v-a', productId: 'p-1' } as unknown as ProductVariant,
        { id: 'v-b', productId: 'p-2' } as unknown as ProductVariant,
      ]);

      const result = await service.getBatch('batch-1');

      expect(products.getVariantsByIds).toHaveBeenCalledTimes(1);
      expect(products.getVariantsByIds).toHaveBeenCalledWith(['v-a', 'v-b']);
      expect(result?.productIdByVariantId).toEqual({ 'v-a': 'p-1', 'v-b': 'p-2' });
    });

    it('omits a variant that no longer resolves rather than defaulting it (#2234)', async () => {
      bulkBatchRepo.findById.mockResolvedValue(makeBatch());
      offerCreationRecords.findByBulkBatchId.mockResolvedValue([
        { id: 'r-1', internalVariantId: 'v-gone' } as unknown as OfferCreationRecord,
      ]);
      products.getVariantsByIds.mockResolvedValue([]);

      const result = await service.getBatch('batch-1');

      expect(result?.productIdByVariantId).toEqual({});
    });

    it('skips the variant lookup for a batch with no records (#2234)', async () => {
      bulkBatchRepo.findById.mockResolvedValue(makeBatch());
      offerCreationRecords.findByBulkBatchId.mockResolvedValue([]);

      const result = await service.getBatch('batch-1');

      expect(products.getVariantsByIds).not.toHaveBeenCalled();
      expect(result?.productIdByVariantId).toEqual({});
    });
  });
});
