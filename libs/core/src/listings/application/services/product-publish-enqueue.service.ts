/**
 * Product Publish Enqueue Service
 *
 * Pre-enqueue orchestration for outbound shop publish (#1044): resolves the
 * `ProductPublisher` adapter (validating connection existence / status /
 * capability), pre-creates the `ListingCreationRecord`, and enqueues the
 * `shop.product.publish` sync job. The shop-side sibling of
 * `OfferCreationEnqueueService`, and the single per-child primitive both the
 * single-publish controller and the bulk submit service (#1044) fan out through.
 *
 * Post-enqueue orchestration (builder + adapter call + mapping persistence)
 * lives in `ProductPublishExecutionService` (#1042), invoked by the worker.
 *
 * @module libs/core/src/listings/application/services
 * @implements {IProductPublishEnqueueService}
 */

import { Inject, Injectable } from '@nestjs/common';

import type { ShopProductManagerPort } from '@openlinker/core/listings';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  JobEnqueuePort,
  JOB_ENQUEUE_TOKEN,
  type ShopProductPublishPayloadV1,
  type ShopProductPublishPayloadV2,
} from '@openlinker/core/sync';

import { ensurePublishTargetAllowed } from '../../domain/ensure-publish-target-allowed';
import { ListingCreationRecordRepositoryPort } from '../../domain/ports/listing-creation-record-repository.port';
import {
  LISTING_CREATION_STATUS,
  type ShopPublishRequestSnapshot,
} from '../../domain/types/listing-creation-record.types';
import { LISTING_CREATION_RECORD_REPOSITORY_TOKEN } from '../../listings.tokens';
import type { IProductPublishEnqueueService } from '../interfaces/product-publish-enqueue.service.interface';
import type {
  EnqueueProductPublishInput,
  EnqueueProductPublishResult,
} from '../types/product-publish-enqueue.types';

@Injectable()
export class ProductPublishEnqueueService implements IProductPublishEnqueueService {
  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(LISTING_CREATION_RECORD_REPOSITORY_TOKEN)
    private readonly listingRecords: ListingCreationRecordRepositoryPort,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort,
  ) {}

  async enqueuePublish(input: EnqueueProductPublishInput): Promise<EnqueueProductPublishResult> {
    // 1. Resolve the adapter. getCapabilityAdapter handles the connection
    //    existence / status / capability cascade and surfaces the right
    //    exception for each failure mode. `publishProduct` is the base method
    //    of ShopProductManagerPort, so no sub-capability guard is needed.
    await this.integrationsService.getCapabilityAdapter<ShopProductManagerPort>(
      input.connectionId,
      'ProductPublisher',
    );
    //    A legacy master+publisher connection is refused before anything is
    //    persisted or queued (the worker re-checks for jobs queued earlier).
    const { connection } = await this.integrationsService.getAdapter(input.connectionId);
    ensurePublishTargetAllowed(connection);

    // 2. Pre-create the record so the HTTP response carries an id clients can
    //    poll immediately. `bulkBatchId` is forwarded straight through so
    //    per-batch summary reads see the row before the worker terminates.
    //    The per-item request snapshot (#1845) is persisted so the bulk retry
    //    can rebuild the original payload for a failed child without re-deriving
    //    it (mirrors the offer path's `OfferCreationRecord.request`).
    const record = await this.listingRecords.create({
      internalVariantId: input.internalVariantId,
      connectionId: input.connectionId,
      status: LISTING_CREATION_STATUS.Pending,
      externalProductId: null,
      errors: null,
      request: this.buildRequestSnapshot(input),
      ...(input.bulkBatchId !== undefined && { bulkBatchId: input.bulkBatchId }),
    });

    // 3. Enqueue. Bulk submissions emit V2 (carrying `bulkBatchId` +
    //    `listingCreationRecordId`) so the worker handler advances the shared
    //    batch counter on terminal status; single publishes emit V1. Each
    //    branch is `satisfies`-checked against its version interface to stay
    //    structurally assignable to the enqueue payload's Record<string, unknown>.
    const payload =
      input.bulkBatchId !== undefined
        ? ({
            schemaVersion: 2 as const,
            internalVariantId: input.internalVariantId,
            status: input.status,
            ...(input.stock !== undefined && { stock: input.stock }),
            ...(input.keepShopState === true && { keepShopState: true as const }),
            bulkBatchId: input.bulkBatchId,
            listingCreationRecordId: record.id,
            ...(input.price !== undefined && { price: input.price }),
            ...(input.content !== undefined && { content: input.content }),
            ...(input.commerce !== undefined && { commerce: input.commerce }),
            ...(input.destinationCategoryIds !== undefined && {
              destinationCategoryIds: input.destinationCategoryIds,
            }),
            ...(input.parameters !== undefined && { parameters: input.parameters }),
            ...(input.generateDescription !== undefined && {
              generateDescription: input.generateDescription,
            }),
            ...(input.descriptionTone !== undefined && {
              descriptionTone: input.descriptionTone,
            }),
            ...(input.idempotencyKey !== undefined && { idempotencyKey: input.idempotencyKey }),
          } satisfies ShopProductPublishPayloadV2)
        : ({
            schemaVersion: 1 as const,
            internalVariantId: input.internalVariantId,
            status: input.status,
            ...(input.stock !== undefined && { stock: input.stock }),
            ...(input.keepShopState === true && { keepShopState: true as const }),
            listingCreationRecordId: record.id,
            ...(input.price !== undefined && { price: input.price }),
            ...(input.content !== undefined && { content: input.content }),
            ...(input.commerce !== undefined && { commerce: input.commerce }),
            ...(input.destinationCategoryIds !== undefined && {
              destinationCategoryIds: input.destinationCategoryIds,
            }),
            ...(input.parameters !== undefined && { parameters: input.parameters }),
            ...(input.generateDescription !== undefined && {
              generateDescription: input.generateDescription,
            }),
            ...(input.descriptionTone !== undefined && {
              descriptionTone: input.descriptionTone,
            }),
            ...(input.idempotencyKey !== undefined && { idempotencyKey: input.idempotencyKey }),
          } satisfies ShopProductPublishPayloadV1);

    // Bulk default idempotency key includes the batchId so the same variant
    // re-included in a later batch isn't dropped by the job-dedup gate.
    const defaultIdempotencyKey =
      input.bulkBatchId !== undefined
        ? `bulk-publish:${input.bulkBatchId}:variant:${input.internalVariantId}`
        : `shop-publish:${record.id}`;

    const { jobId } = await this.jobEnqueue.enqueueJob({
      jobType: 'shop.product.publish',
      connectionId: input.connectionId,
      idempotencyKey: input.idempotencyKey ?? defaultIdempotencyKey,
      payload,
    });

    return { jobId, listingCreationRecord: record };
  }

  /**
   * Capture the neutral per-item publish request as a retry snapshot (#1845).
   * Only fields present on the input are carried; batch-scoped / shared flags
   * are intentionally excluded (they live on the batch `sharedConfig`).
   */
  private buildRequestSnapshot(input: EnqueueProductPublishInput): ShopPublishRequestSnapshot {
    return {
      internalVariantId: input.internalVariantId,
      status: input.status,
      ...(input.stock !== undefined && { stock: input.stock }),
      ...(input.keepShopState === true && { keepShopState: true as const }),
      ...(input.price !== undefined && { price: input.price }),
      ...(input.destinationCategoryIds !== undefined && {
        destinationCategoryIds: input.destinationCategoryIds,
      }),
      ...(input.content !== undefined && { content: input.content }),
      ...(input.commerce !== undefined && { commerce: input.commerce }),
      ...(input.parameters !== undefined && { parameters: input.parameters }),
    };
  }
}
