/**
 * Product Publish Execution Service
 *
 * Owns the orchestration policy for publishing a product onto a shop destination
 * (OL → WooCommerce / Shopify, #1042, ADR-024). The `shop.product.publish`
 * worker handler and the future REST endpoint (#1044) both delegate here so
 * publish semantics stay in one place (architecture-overview.md §6).
 *
 * Flow:
 *   1. Load or create the ListingCreationRecord.
 *   2. Resolve create-vs-upsert: look up the `ShopProduct` IdentifierMapping for
 *      this (variant, connection) → set `externalProductId` for an upsert.
 *   3. Build the neutral PublishProductCommand (ProductPublishBuilderService).
 *   4. For a grouped (multi-variant) command, also resolve the PARENT
 *      `ShopProduct` mapping keyed on `variantGroup.groupId` and stamp
 *      `variantGroup.externalParentProductId` (#1836).
 *   5. Resolve the shop adapter and call `publishProduct`.
 *   6. On first publish, persist the variant IdentifierMapping (idempotent on
 *      retry); for a grouped command, also persist the parent's mapping the
 *      first time it resolves.
 *   7. When the shop reports a separate variant-grain id, make sure a
 *      `ShopProductVariant` mapping holds it (on every publish, so products
 *      published before the id was reported are back-filled).
 *   8. Update the record with externalProductId + final status.
 *
 * Terminal domain failures (builder validation, master-catalog misconfig, shop
 * reject) are caught and recorded as `status='failed'`; the method resolves
 * normally so the worker runner treats the job as succeeded and does not retry.
 * Transient / unknown errors propagate.
 *
 * Concurrency: two concurrent *first* publishes of the same variant create two
 * distinct shop products (shop create is not platform-idempotent; the mapping
 * records one). Bounded by the job-level `idempotencyKey` dedup (#726
 * at-most-once enqueue) — the enqueue gate is the guard, not a DB constraint.
 * The grouped parent mapping (#1836) has the same race shape when two sibling
 * variants' jobs run concurrently and both find no parent yet — the losing
 * `createMapping` swallows the duplicate once it verifies the winner's mapping
 * points to the same group (product) id.
 *
 * @module libs/core/src/listings/application/services
 * @implements {IProductPublishExecutionService}
 */

import { Inject, Injectable } from '@nestjs/common';

import {
  CORE_ENTITY_TYPE,
  DuplicateIdentifierMappingError,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type {
  CreateOfferValidationError,
  PublishProductCommand,
  PublishProductResult,
  ShopProductManagerPort,
} from '@openlinker/core/listings';
import {
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
} from '@openlinker/core/listings';
import type { JobOutcome } from '@openlinker/core/sync';
import { ContendedWriteError, SYNC_LOCK_TOKEN, type SyncLockPort } from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import type { ListingCreationRecord } from '../../domain/entities/listing-creation-record.entity';
import { ensurePublishTargetAllowed } from '../../domain/ensure-publish-target-allowed';
import { ShopPublishMasterPublisherConflictException } from '../../domain/exceptions/shop-publish-master-publisher-conflict.exception';
import { ListingCreationInvariantException } from '../../domain/exceptions/listing-creation-invariant.exception';
import { ListingCreationRecordNotFoundException } from '../../domain/exceptions/listing-creation-record-not-found.exception';
import { MasterCatalogConnectionNotConfiguredException } from '../../domain/exceptions/master-catalog-connection-not-configured.exception';
import { ShopProductMappingConflictException } from '../../domain/exceptions/shop-product-mapping-conflict.exception';
import type { ProductPublishBuilderValidationIssue } from '../../domain/exceptions/product-publish-builder-validation.exception';
import { ProductPublishBuilderValidationException } from '../../domain/exceptions/product-publish-builder-validation.exception';
import { ListingCreationRecordRepositoryPort } from '../../domain/ports/listing-creation-record-repository.port';
import {
  LISTING_CREATION_STATUS,
  type ListingCreationError,
} from '../../domain/types/listing-creation-record.types';
import {
  LISTING_CREATION_RECORD_REPOSITORY_TOKEN,
  PRODUCT_PUBLISH_BUILDER_SERVICE_TOKEN,
} from '../../listings.tokens';
import { IProductPublishBuilderService } from '../interfaces/product-publish-builder.service.interface';
import type { IProductPublishExecutionService } from '../interfaces/product-publish-execution.service.interface';
import type {
  ExecutePublishProductInput,
  ExecutePublishProductResult,
} from '../types/product-publish-execution.types';

/**
 * Covers one grouped publish: parent resolution, the shop call and the parent mapping write.
 * Publishes to one shop share its request limit (PrestaShop: 60 a minute, about 20 requests
 * for a first variant, 8 publishes at once), so one can take minutes. A lock that ends first
 * lets a sibling create a second parent.
 */
const GROUP_PUBLISH_LOCK_TTL_MS = 600_000;

@Injectable()
export class ProductPublishExecutionService implements IProductPublishExecutionService {
  private readonly logger = new Logger(ProductPublishExecutionService.name);

  constructor(
    @Inject(PRODUCT_PUBLISH_BUILDER_SERVICE_TOKEN)
    private readonly builder: IProductPublishBuilderService,
    @Inject(LISTING_CREATION_RECORD_REPOSITORY_TOKEN)
    private readonly listingRecords: ListingCreationRecordRepositoryPort,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly syncLock: SyncLockPort
  ) {}

  async executePublish(input: ExecutePublishProductInput): Promise<ExecutePublishProductResult> {
    const record = await this.loadOrCreateRecord(input);

    // A legacy connection holding both ProductMaster and ProductPublisher
    // cannot be published to: recorded as a terminal failure (business_failure,
    // ADR-007) so a job queued before the guard existed does not retry.
    try {
      const { connection } = await this.integrationsService.getAdapter(input.connectionId);
      ensurePublishTargetAllowed(connection);
    } catch (error) {
      if (error instanceof ShopPublishMasterPublisherConflictException) {
        const updated = await this.listingRecords.updateStatus(
          record.id,
          LISTING_CREATION_STATUS.Failed,
          [
            {
              field: 'connection.enabledCapabilities',
              code: 'SHOP_PUBLISH_MASTER_PUBLISHER_CONFLICT',
              message: error.message,
            },
          ]
        );
        return this.buildResult(updated, input.connectionId);
      }
      throw error;
    }

    // Create-vs-upsert: the `ShopProduct` mapping is keyed (entityType,
    // internalId) on the reverse lookup, so filter by connectionId to get
    // *this* shop's external product id.
    const existingExternalProductId = await this.resolveExistingExternalProductId(input);

    let command: PublishProductCommand;
    try {
      command = await this.builder.buildPublishProductCommand({
        internalVariantId: input.internalVariantId,
        connectionId: input.connectionId,
        stock: input.stock,
        keepShopState: input.keepShopState,
        status: input.status,
        price: input.price,
        content: input.content,
        commerce: input.commerce,
        destinationCategoryIds: input.destinationCategoryIds,
        parameters: input.parameters,
        idempotencyKey: input.idempotencyKey,
      });
    } catch (error) {
      const terminal = this.mapBuilderException(error);
      if (terminal) {
        const updated = await this.listingRecords.updateStatus(
          record.id,
          LISTING_CREATION_STATUS.Failed,
          terminal
        );
        return this.buildResult(updated, input.connectionId);
      }
      throw error;
    }

    if (existingExternalProductId) {
      command = { ...command, externalProductId: existingExternalProductId };
    }

    // #3962 — sibling variants of one grouped product are serialised per
    // (connection, product): two siblings publishing at once both found no
    // parent mapping and each created a shop parent, splitting the product
    // in two and leaving one variation under a parent OL does not know. A
    // contended sibling is deferred penalty-free (`ContendedWriteError`) and
    // on retry finds the winner's parent mapping.
    const groupLockKey = command.variantGroup
      ? `shop-publish-group:${input.connectionId}:${command.variantGroup.groupId}`
      : null;
    const groupLock = groupLockKey
      ? await this.syncLock.acquire(groupLockKey, GROUP_PUBLISH_LOCK_TTL_MS)
      : null;
    if (groupLockKey && !groupLock) {
      throw new ContendedWriteError(
        `Another variant of this product is being published to connection ${input.connectionId}`,
        groupLockKey
      );
    }
    try {
      // #1836 — a grouped (multi-variant) publish additionally resolves the
      // PARENT variable-product mapping (keyed on `variantGroup.groupId`, the OL
      // product id — distinct internalId from the variant's own mapping, so both
      // live in the same `ShopProduct` entityType without collision). Absent ⇒
      // the adapter creates the parent as part of this call.
      let existingParentExternalProductId: string | null = null;
      if (command.variantGroup) {
        existingParentExternalProductId = await this.resolveExistingExternalProductIdFor(
          command.variantGroup.groupId,
          input.connectionId
        );
        command = {
          ...command,
          variantGroup: {
            ...command.variantGroup,
            externalParentProductId: existingParentExternalProductId,
          },
        };
      }

      const adapter = await this.integrationsService.getCapabilityAdapter<ShopProductManagerPort>(
        input.connectionId,
        'ProductPublisher'
      );

      // Tracks whether the mapping still needs writing after the publish call. A
      // first publish (no existing mapping) always writes; a stale-mapping
      // recovery deletes the dead mapping and re-creates, so it must write too.
      let mappingNeedsCreate = !existingExternalProductId;
      // #1836 — same tracking for the grouped parent mapping, independent of the
      // variant's own mapping lifecycle (a variant re-publish after the parent
      // already exists must not re-write the parent mapping). `let` because a
      // parent-level stale-mapping recovery (below) also forces a re-write.
      let parentMappingNeedsCreate =
        command.variantGroup != null && !existingParentExternalProductId;

      let result: PublishProductResult;
      try {
        result = await adapter.publishProduct(command);
      } catch (error) {
        if (error instanceof ProductPublishTargetNotFoundException) {
          // The adapter reports which id actually 404'd — a grouped publish has
          // TWO distinct upsert targets (the variant's own variation id and the
          // shared parent's id, resolved separately above), and only recovering
          // whichever one is truly stale avoids deleting a perfectly-fine
          // mapping or leaving a dead parent mapping in place forever (whole-epic
          // review finding #1).
          const staleId = error.externalProductId;
          if (existingExternalProductId && staleId === existingExternalProductId) {
            try {
              result = await this.recreateAfterStaleUpsertTarget(
                adapter,
                command,
                input,
                existingExternalProductId
              );
              mappingNeedsCreate = true;
            } catch (recoveryError) {
              // A rejection on the recovery create is a terminal business failure,
              // exactly like a rejection on the first-attempt create path — record
              // it as `failed` instead of letting it escape as an unhandled throw
              // (which would retry/dead the job).
              if (recoveryError instanceof ProductPublishRejectedException) {
                return this.recordRejection(record.id, input.connectionId, recoveryError);
              }
              throw recoveryError;
            }
          } else if (
            command.variantGroup &&
            existingParentExternalProductId &&
            staleId === existingParentExternalProductId
          ) {
            try {
              result = await this.recreateAfterStaleParentTarget(
                adapter,
                command,
                input,
                existingParentExternalProductId,
                existingExternalProductId
              );
              parentMappingNeedsCreate = true;
              // A WooCommerce `type:'variable'` parent CASCADE-DELETES its child
              // variations when it's deleted shop-side — the stale-parent recovery
              // above therefore also invalidates this sibling's own variation id
              // (if it had one), not just the parent id. Force the variant's own
              // mapping to be (re)written too, mirroring
              // `recreateAfterStaleUpsertTarget`'s posture.
              mappingNeedsCreate = true;
            } catch (recoveryError) {
              if (recoveryError instanceof ProductPublishRejectedException) {
                return this.recordRejection(record.id, input.connectionId, recoveryError);
              }
              throw recoveryError;
            }
          } else {
            throw error;
          }
        } else if (error instanceof ProductPublishRejectedException) {
          return this.recordRejection(record.id, input.connectionId, error);
        } else {
          throw error;
        }
      }

      // First publish (or stale-mapping recovery) — persist the variant →
      // external-product mapping. Upserts already have it.
      //
      // Concurrency-safe first publish (#1845): two concurrent first publishes of
      // the same variant both call `createMapping`; the loser gets
      // `DuplicateIdentifierMappingError`. Swallowing it blindly is wrong — a
      // divergent mapping (a DIFFERENT internal variant already claiming this
      // shop product) is a real conflict that would silently mis-link. Re-read the
      // now-existing mapping and swallow ONLY when it points to the same internal
      // variant id; otherwise rethrow so the job dead-letters instead of
      // corrupting the identity graph.
      if (mappingNeedsCreate) {
        try {
          await this.identifierMapping.createMapping(
            CORE_ENTITY_TYPE.ShopProduct,
            result.externalProductId,
            input.connectionId,
            input.internalVariantId
          );
        } catch (error) {
          if (!(error instanceof DuplicateIdentifierMappingError)) {
            throw error;
          }
          await this.assertMappingClaimsSameVariant(input, result.externalProductId);
        }
      }

      // #1836 — persist the grouped PARENT mapping the first time it resolves.
      // `result.externalParentProductId` is populated by the adapter whenever
      // `command.variantGroup` was set (created just now, or reused — either
      // way idempotent to write once). Same concurrency-safe posture as the
      // variant mapping above: two siblings racing to create the parent for the
      // first time both attempt the insert; the loser swallows the duplicate
      // only if the winner's mapping claims the same group (product) id.
      if (parentMappingNeedsCreate && result.externalParentProductId) {
        const groupId = command.variantGroup?.groupId;
        if (groupId) {
          try {
            await this.identifierMapping.createMapping(
              CORE_ENTITY_TYPE.ShopProduct,
              result.externalParentProductId,
              input.connectionId,
              groupId
            );
          } catch (error) {
            if (!(error instanceof DuplicateIdentifierMappingError)) {
              throw error;
            }
            await this.assertMappingClaimsSameInternalId(
              result.externalParentProductId,
              input.connectionId,
              groupId
            );
          }
        }
      }

      if (result.externalVariantId) {
        await this.ensureVariantGrainMapping(input, result.externalVariantId);
      }

      if (result.warnings?.length) {
        this.logger.warn(
          `Shop publish completed with non-fatal adapter warnings. connectionId=${input.connectionId} internalVariantId=${input.internalVariantId} externalProductId=${result.externalProductId} warnings=${JSON.stringify(result.warnings)}`
        );
      }

      const finalRecord = await this.listingRecords.updateExternalIdAndStatus(
        record.id,
        result.externalProductId,
        result.status,
        null,
        result.warnings?.length ? result.warnings : null
      );
      return this.buildResult(finalRecord, input.connectionId);
    } finally {
      if (groupLockKey && groupLock) {
        await this.syncLock.release(groupLockKey, groupLock);
      }
    }
  }

  /**
   * Record a shop-publish rejection as a terminal `failed` record and build the
   * `business_failure` result. Shared by the first-attempt create/upsert path
   * and the stale-mapping recovery-create path so both classify a rejection
   * identically.
   */
  private async recordRejection(
    recordId: string,
    connectionId: string,
    error: ProductPublishRejectedException
  ): Promise<ExecutePublishProductResult> {
    const updated = await this.listingRecords.updateStatus(
      recordId,
      LISTING_CREATION_STATUS.Failed,
      this.mapRejectionErrors(error)
    );
    return this.buildResult(updated, connectionId);
  }

  /**
   * Recover from a stale `ShopProduct` mapping whose upsert target no longer
   * exists shop-side. Deletes the dead mapping and re-publishes the same command
   * as a create (no `externalProductId`), returning the fresh publish result.
   * The caller then persists the new mapping.
   */
  private async recreateAfterStaleUpsertTarget(
    adapter: ShopProductManagerPort,
    command: PublishProductCommand,
    input: ExecutePublishProductInput,
    staleExternalProductId: string
  ): Promise<PublishProductResult> {
    this.logger.warn(
      `Stale ShopProduct mapping detected; upsert target missing shop-side. ` +
        `Deleting mapping and re-creating. connectionId=${input.connectionId} ` +
        `internalVariantId=${input.internalVariantId} staleExternalProductId=${staleExternalProductId}`
    );
    await this.identifierMapping.deleteMapping(
      CORE_ENTITY_TYPE.ShopProduct,
      staleExternalProductId,
      input.connectionId
    );
    const createCommand: PublishProductCommand = { ...command, externalProductId: null };
    return adapter.publishProduct(createCommand);
  }

  /**
   * Recover from a stale grouped-parent `ShopProduct` mapping (whole-epic review
   * finding #1) — the PARENT id resolved onto `command.variantGroup.externalParentProductId`
   * no longer exists shop-side (the parent upsert 404'd, not the variation
   * upsert). Deletes the dead parent mapping and re-publishes the same command
   * with `variantGroup.externalParentProductId` cleared so the adapter creates a
   * fresh parent; the caller then persists the new parent mapping. Distinct from
   * {@link recreateAfterStaleUpsertTarget}, which recovers the variant/variation's
   * OWN stale mapping — the two are mutually exclusive per invocation because
   * only one id can be the one that actually 404'd.
   *
   * A deleted WooCommerce `type:'variable'` parent CASCADE-DELETES its child
   * variations, so if this variant already had its own mapping
   * (`existingVariantExternalProductId`), that variation id is dead too — not
   * just the parent's. The retried command therefore ALSO clears
   * `externalProductId` (forcing the adapter's variation upsert to CREATE
   * instead of PUT against a variation id that no longer exists under the
   * freshly-created parent), and the dead variant mapping is deleted alongside
   * the parent's so both are cleanly re-created by the caller.
   */
  private async recreateAfterStaleParentTarget(
    adapter: ShopProductManagerPort,
    command: PublishProductCommand,
    input: ExecutePublishProductInput,
    staleParentExternalProductId: string,
    existingVariantExternalProductId: string | null
  ): Promise<PublishProductResult> {
    this.logger.warn(
      `Stale ShopProduct PARENT mapping detected; grouped-parent upsert target missing shop-side. ` +
        `Deleting parent mapping and re-creating. connectionId=${input.connectionId} ` +
        `internalVariantId=${input.internalVariantId} staleParentExternalProductId=${staleParentExternalProductId} ` +
        `existingVariantExternalProductId=${existingVariantExternalProductId ?? '<none>'}`
    );
    await this.identifierMapping.deleteMapping(
      CORE_ENTITY_TYPE.ShopProduct,
      staleParentExternalProductId,
      input.connectionId
    );
    if (existingVariantExternalProductId) {
      // The parent's cascade-delete took this variant's own variation with it —
      // its mapping is equally stale and must not survive to be reused as an
      // upsert target against the fresh parent (which has zero variations).
      await this.identifierMapping.deleteMapping(
        CORE_ENTITY_TYPE.ShopProduct,
        existingVariantExternalProductId,
        input.connectionId
      );
    }
    const retriedCommand: PublishProductCommand = {
      ...command,
      externalProductId: null,
      variantGroup: command.variantGroup
        ? { ...command.variantGroup, externalParentProductId: null }
        : command.variantGroup,
    };
    return adapter.publishProduct(retriedCommand);
  }

  /**
   * Verify a concurrency-lost mapping insert resolved to the SAME variant
   * (#1845). Re-reads the internal id mapped to (ShopProduct, externalProductId,
   * connectionId); swallows only when it equals the variant being published,
   * otherwise throws `ShopProductMappingConflictException`. A null read (the
   * racing insert has not committed yet, or was rolled back) is treated as
   * benign — the mapping will be reconciled on the next publish rather than
   * failing this job on a transient visibility gap.
   */
  private async assertMappingClaimsSameVariant(
    input: ExecutePublishProductInput,
    externalProductId: string
  ): Promise<void> {
    await this.assertMappingClaimsSameInternalId(
      externalProductId,
      input.connectionId,
      input.internalVariantId
    );
  }

  /**
   * Generic form of the same-internal-id assertion (#1836), reused for the
   * grouped parent mapping (`internalId` = the OL product id) alongside the
   * variant's own mapping. See {@link assertMappingClaimsSameVariant} for the
   * concurrency rationale.
   */
  private async assertMappingClaimsSameInternalId(
    externalId: string,
    connectionId: string,
    expectedInternalId: string,
    entityType: string = CORE_ENTITY_TYPE.ShopProduct
  ): Promise<void> {
    const mappedInternalId = await this.identifierMapping.getInternalId(
      entityType,
      externalId,
      connectionId
    );
    if (mappedInternalId !== null && mappedInternalId !== expectedInternalId) {
      throw new ShopProductMappingConflictException(
        externalId,
        connectionId,
        expectedInternalId,
        mappedInternalId
      );
    }
  }

  /**
   * Persist the shop's variant-grain id (`PublishProductResult.externalVariantId`)
   * as a `ShopProductVariant` mapping, so an order line carrying that id resolves
   * back to the variant OpenLinker published.
   *
   * Runs on every publish that reports the id, not only on the first one: a
   * product published before the adapter reported it has a `ShopProduct`
   * mapping and no variant one, and its next re-publish is the only moment the
   * gap can close. The read first keeps a routine re-publish from attempting an
   * insert that is bound to collide. A mapping claiming a DIFFERENT variant is
   * the same identity conflict the product mapping refuses, and is refused the
   * same way rather than leaving orders to resolve to the wrong variant.
   */
  private async ensureVariantGrainMapping(
    input: ExecutePublishProductInput,
    externalVariantId: string
  ): Promise<void> {
    const entityType = CORE_ENTITY_TYPE.ShopProductVariant;
    const mapped = await this.identifierMapping.getInternalId(
      entityType,
      externalVariantId,
      input.connectionId
    );
    if (mapped === input.internalVariantId) {
      return;
    }
    if (mapped !== null) {
      throw new ShopProductMappingConflictException(
        externalVariantId,
        input.connectionId,
        input.internalVariantId,
        mapped
      );
    }
    // The shop variant id changed (the shop product was deleted and re-created
    // by the stale-target recovery): the old record would otherwise survive and
    // leave the variant with two ShopProductVariant mappings on this connection.
    const previous = await this.identifierMapping.getExternalIds(
      entityType,
      input.internalVariantId
    );
    for (const old of previous) {
      if (
        old.entityType === entityType &&
        old.connectionId === input.connectionId &&
        old.externalId !== externalVariantId
      ) {
        await this.identifierMapping.deleteMapping(entityType, old.externalId, input.connectionId);
      }
    }
    try {
      await this.identifierMapping.createMapping(
        entityType,
        externalVariantId,
        input.connectionId,
        input.internalVariantId
      );
    } catch (error) {
      if (!(error instanceof DuplicateIdentifierMappingError)) {
        throw error;
      }
      await this.assertMappingClaimsSameInternalId(
        externalVariantId,
        input.connectionId,
        input.internalVariantId,
        entityType
      );
    }
  }

  private async resolveExistingExternalProductId(
    input: ExecutePublishProductInput
  ): Promise<string | null> {
    return this.resolveExistingExternalProductIdFor(input.internalVariantId, input.connectionId);
  }

  /**
   * Generic `ShopProduct` mapping lookup, scoped by connection (#1836). Shared
   * by the variant's own mapping (`internalId` = variant id) and the grouped
   * parent's mapping (`internalId` = the OL product id) — both live in the
   * same `ShopProduct` entityType without collision since variant and product
   * internal ids are distinctly prefixed (`ol_variant_*` vs `ol_product_*`).
   */
  private async resolveExistingExternalProductIdFor(
    internalId: string,
    connectionId: string
  ): Promise<string | null> {
    const mappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.ShopProduct,
      internalId
    );
    const forConnection = mappings.find((m) => m.connectionId === connectionId);
    return forConnection?.externalId ?? null;
  }

  private async loadOrCreateRecord(
    input: ExecutePublishProductInput
  ): Promise<ListingCreationRecord> {
    if (input.listingCreationRecordId) {
      const existing = await this.listingRecords.findById(input.listingCreationRecordId);
      if (!existing) {
        throw new ListingCreationRecordNotFoundException(input.listingCreationRecordId);
      }
      return existing;
    }
    return this.listingRecords.create({
      internalVariantId: input.internalVariantId,
      connectionId: input.connectionId,
      status: LISTING_CREATION_STATUS.Pending,
      externalProductId: null,
      errors: null,
    });
  }

  /**
   * Map an `ListingCreationRecord` to its `JobOutcome`. `published`/`draft` →
   * `ok` (the publish itself succeeded); `failed` → `business_failure`. A final
   * `pending` is an unreachable invariant.
   */
  private recordToOutcome(record: ListingCreationRecord): JobOutcome {
    switch (record.status) {
      case LISTING_CREATION_STATUS.Failed:
        return 'business_failure';
      case LISTING_CREATION_STATUS.Published:
      case LISTING_CREATION_STATUS.Draft:
        return 'ok';
      case LISTING_CREATION_STATUS.Pending:
        throw new ListingCreationInvariantException(record.id, record.status);
      default: {
        const _exhaustive: never = record.status;
        return _exhaustive;
      }
    }
  }

  private buildResult(
    record: ListingCreationRecord,
    connectionId: string
  ): ExecutePublishProductResult {
    const outcome = this.recordToOutcome(record);
    if (outcome === 'business_failure') {
      this.logger.warn(
        `Product publish recorded business_failure. recordId=${record.id} connectionId=${connectionId} errorCount=${record.errors?.length ?? 0}`
      );
    }
    return { listingCreationRecord: record, outcome };
  }

  private mapBuilderException(error: unknown): ListingCreationError[] | null {
    if (error instanceof ProductPublishBuilderValidationException) {
      return error.issues.map((issue: ProductPublishBuilderValidationIssue) => ({
        field: issue.field,
        code: issue.code,
        message: issue.message,
      }));
    }
    if (error instanceof MasterCatalogConnectionNotConfiguredException) {
      // Re-word channel-neutral for the shop record — the shared exception's
      // message is marketplace/offer-worded (reused from the offer path).
      return [
        {
          field: 'connection.config.masterCatalogConnectionId',
          code: 'MASTER_CATALOG_NOT_CONFIGURED',
          message: `Shop connection ${error.marketplaceConnectionId} has no masterCatalogConnectionId configured; cannot resolve master product data to publish`,
        },
      ];
    }
    return null;
  }

  private mapRejectionErrors(error: ProductPublishRejectedException): ListingCreationError[] {
    return error.errors.map((e: CreateOfferValidationError) => ({
      field: e.field,
      code: e.code,
      message: e.message,
    }));
  }
}
