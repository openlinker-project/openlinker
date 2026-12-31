/**
 * Price Change Apply Service (#3144, ADR-072; extracted per #3161 review
 * finding "BLOCKING — two cross-context `*RepositoryPort` imports")
 *
 * Owns the orchestration policy behind `pricing.propagateToMarketplaces` —
 * the terminal write for a single price change, whether it arrived via an
 * accepted/edited review-queue episode or directly from an `automatic`-mode
 * detection (#3143). Moved here from
 * `apps/worker/src/sync/handlers/price-change-apply.handler.ts`, which
 * previously did all of this inline and imported
 * `PriceChangeEpisodeRepositoryPort` / `PriceChangeAutoAppliedLogRepositoryPort`
 * directly — denied by `check-cross-context-imports.mjs` for any consumer
 * outside `libs/core` (`docs/architecture-overview.md § Cross-context
 * dependencies in core` — "Intra-context contract … Cross-context callers go
 * through `I*Service`"), and out of place per architecture-overview.md § 7
 * Sync Manager ("sync orchestration policies live in core application
 * services … not in worker handlers").
 *
 * Follows ADR-007's status/outcome split: a DETERMINISTIC, non-retryable
 * condition resolves normally with `outcome: 'business_failure'` on the SAME
 * attempt rather than throwing — a currency-mismatch block, a missing
 * episode, or a destination with neither `OfferManager` nor `ProductPublisher`
 * enabled/supported cannot be fixed by retrying the identical call. A
 * transient failure (network error, an unclassified marketplace/shop
 * rejection) propagates and is left to `SyncJobRunner`'s ordinary
 * retry/backoff + per-plugin `RetryClassifierPort` machinery — the runner
 * already unwraps `SyncJobExecutionError.cause` and consults every
 * registered classifier, so a deterministic 4xx an adapter raises as its own
 * typed exception (e.g. Allegro's `AllegroApiException`) is *already*
 * dead-lettered on the first attempt without this service needing to know
 * about it, provided the cause is preserved (which it is, below).
 *
 * @module libs/core/src/listings/application/services
 * @implements {IPriceChangeApplyService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  CONNECTION_PORT_TOKEN,
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type ConnectionPort,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  IInventoryQueryService,
  INVENTORY_QUERY_SERVICE_TOKEN,
  OFFER_QUANTITY_WRITE_LOCK_TTL_MS,
  isWritableQuantityObservation,
  offerQuantityObservationCursorKey,
  offerQuantityWriteLockKey,
} from '@openlinker/core/inventory';
import {
  ISyncCursorsService,
  SYNC_CURSORS_SERVICE_TOKEN,
  SYNC_LOCK_TOKEN,
  SyncLockPort,
  ContendedWriteError,
} from '@openlinker/core/sync';
import { minorUnitExponentFor } from '@openlinker/core/sales-documents';
import { IProductsService, PRODUCTS_SERVICE_TOKEN } from '@openlinker/core/products';
// `OfferManagerPort` / `OfferFieldUpdater` / `isOfferFieldUpdater` /
// `UpdateOfferFieldsReport` are this SAME context's own published contract
// (#3161 re-review, SUGGESTION) — a same-context cross-layer relative import
// (`../..`) rather than a value-import of the main barrel, which is the exact
// runtime-cycle shape #337/#359 split `@openlinker/core/listings/services`
// off the main barrel to prevent (see that subpath's own docblock).
import type { OfferManagerPort } from '../../domain/ports/offer-manager.port';
import {
  isOfferFieldUpdater,
  type OfferFieldUpdater,
} from '../../domain/ports/capabilities/offer-field-updater.capability';
import {
  isOfferPriceBatchUpdater,
  type OfferPriceBatchUpdater,
} from '../../domain/ports/capabilities/offer-price-batch-updater.capability';
import type {
  UpdateOfferPricesBatchItem,
  UpdateOfferPricesBatchResult,
} from '../../domain/types/offer-price-batch-update.types';
import type { UpdateOfferFieldsReport } from '../../domain/types/offer-fields-update.types';
import type { ShopProductManagerPort } from '../../domain/ports/shop-product-manager.port';
import {
  isShopProductPriceUpdater,
  type ShopProductPriceUpdater,
} from '../../domain/ports/capabilities/shop-product-price-updater.capability';
import { ProductPublishTargetNotFoundException } from '../../domain/exceptions/product-publish-target-not-found.exception';
import { ProductPublishRejectedException } from '../../domain/exceptions/product-publish-rejected.exception';
import { AvailabilityUnknownError } from '../../domain/exceptions/availability-unknown.error';
import type { PriceChangeEpisode } from '../../domain/entities/price-change-episode.entity';
// Not `import type` (#3161 review / eslint `consistent-type-imports`): each of
// these is used as a constructor parameter type on `@Injectable()`, so
// TypeScript's decorator-metadata emission needs the binding to survive — the
// same reason `price-change-detection.service.ts` imports `ConnectionPort`
// the identical way.
import { PriceChangeEpisodeRepositoryPort } from '../../domain/ports/price-change-episode-repository.port';
import { PriceChangeAutoAppliedLogRepositoryPort } from '../../domain/ports/price-change-auto-applied-log-repository.port';
import { ListingCreationRecordRepositoryPort } from '../../domain/ports/listing-creation-record-repository.port';
import {
  PRICE_CHANGE_EPISODE_REPOSITORY_TOKEN,
  PRICE_CHANGE_AUTO_APPLIED_LOG_REPOSITORY_TOKEN,
  OFFER_MAPPINGS_SERVICE_TOKEN,
  PRODUCT_PUBLISH_EXECUTION_SERVICE_TOKEN,
  BULK_LISTING_PROGRESS_SERVICE_TOKEN,
  LISTING_CREATION_RECORD_REPOSITORY_TOKEN,
} from '../../listings.tokens';
import { IOfferMappingsService } from './offer-mappings.service.interface';
import { IProductPublishExecutionService } from '../interfaces/product-publish-execution.service.interface';
import { IBulkListingProgressService } from './bulk-listing-progress.service.interface';
import type {
  PriceChangeApplyInput,
  PriceChangeApplyResult,
  PriceChangeBatchApplyResult,
} from '../../domain/types/price-change-apply.types';
import type { ShopPublishRequestSnapshot } from '../../domain/types/listing-creation-record.types';
import type { IPriceChangeApplyService } from './price-change-apply.service.interface';

/**
 * A DETERMINISTIC, non-retryable condition raised while resolving *which*
 * capability to publish through, or while resolving the marketplace offer
 * mapping. Caught by `applyPriceChange` and converted to `business_failure`
 * — never left to propagate, since every one of these is a config/data state
 * that a retry of the identical call cannot change.
 */
class PriceChangeApplyPermanentError extends Error {}

@Injectable()
export class PriceChangeApplyService implements IPriceChangeApplyService {
  private readonly logger = new Logger(PriceChangeApplyService.name);

  constructor(
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(OFFER_MAPPINGS_SERVICE_TOKEN)
    private readonly offerMappings: IOfferMappingsService,
    @Inject(INVENTORY_QUERY_SERVICE_TOKEN)
    private readonly inventoryQuery: IInventoryQueryService,
    @Inject(PRODUCT_PUBLISH_EXECUTION_SERVICE_TOKEN)
    private readonly productPublishExecution: IProductPublishExecutionService,
    @Inject(PRICE_CHANGE_EPISODE_REPOSITORY_TOKEN)
    private readonly episodes: PriceChangeEpisodeRepositoryPort,
    @Inject(PRICE_CHANGE_AUTO_APPLIED_LOG_REPOSITORY_TOKEN)
    private readonly autoAppliedLog: PriceChangeAutoAppliedLogRepositoryPort,
    @Inject(BULK_LISTING_PROGRESS_SERVICE_TOKEN)
    private readonly bulkProgress: IBulkListingProgressService,
    @Inject(LISTING_CREATION_RECORD_REPOSITORY_TOKEN)
    private readonly listingRecords: ListingCreationRecordRepositoryPort,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly syncLock: SyncLockPort,
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly syncCursors: ISyncCursorsService,
    // #3505 — resolves a grouped publish's parent for the price-only write.
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService
  ) {}

  async applyPriceChange(input: PriceChangeApplyInput): Promise<PriceChangeApplyResult> {
    const start = await this.loadEpisode(input);
    if ('result' in start) {
      return start.result;
    }

    try {
      await this.publishPrice(input);
    } catch (error) {
      if (error instanceof PriceChangeApplyPermanentError) {
        return this.terminal(input, error.message, input.episodeId);
      }
      // Transient / unclassified: propagate with `.cause` preserved so the
      // runner's registered `RetryClassifierPort`s (which unwrap
      // `SyncJobExecutionError.cause`) can still recognise a deterministic
      // adapter-native rejection — the caller (the worker handler) wraps
      // this in `SyncJobExecutionError` with `cause: error`.
      throw error;
    }

    return this.finishApplied(input, start.episode);
  }

  /**
   * True when the destination declares a batch price write (#4764), read from
   * metadata only: no adapter is built, so a caller may ask once per job.
   * `applyPriceChanges` still narrows the built adapter, and falls back to
   * one write per input when the probe fails.
   */
  async supportsBatchedApply(destinationConnectionId: string): Promise<boolean> {
    const connection = await this.connections.get(destinationConnectionId);
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    return (
      metadata.supportedCapabilities.includes('OfferManager') &&
      connection.enabledCapabilities.includes('OfferManager') &&
      metadata.supportedCapabilities.includes('OfferPriceBatchUpdater')
    );
  }

  /**
   * Applies many price changes of one destination (#4764). Each input keeps
   * the rules of `applyPriceChange`: its own episode, terminal outcome, bulk
   * progress and auto-applied log entry. Only the write differs: the prices go
   * out in one `updateOfferPricesBatch` call per round. Two inputs for the same
   * offer go to separate rounds, in input order, so the later price is sent
   * last.
   *
   * Never throws. A throw that `applyPriceChange` would raise for one input is
   * returned as that input's `error`, so the caller settles each job as the
   * runner would have settled it alone. A destination without the batch write
   * gets one `applyPriceChange` per input.
   */
  async applyPriceChanges(
    inputs: readonly PriceChangeApplyInput[]
  ): Promise<PriceChangeBatchApplyResult[]> {
    const destination = inputs[0]?.destinationConnectionId;
    const adapter =
      inputs.length > 1 && destination !== undefined
        ? await this.resolveBatchAdapter(destination)
        : null;
    if (adapter === null) {
      return this.applyOneByOne(inputs);
    }

    const results: Array<PriceChangeBatchApplyResult | undefined> = inputs.map(() => undefined);
    const prepared: PreparedBatchInput[] = [];
    for (const [index, input] of inputs.entries()) {
      if (input.destinationConnectionId !== destination) {
        results[index] = await this.applyOneSafely(input);
        continue;
      }
      const outcome = await this.prepareBatchInput(input, index);
      if ('result' in outcome) {
        results[index] = outcome.result;
      } else {
        prepared.push(outcome.prepared);
      }
    }

    const outcomes = await this.sendPriceRounds(adapter, prepared);
    for (const entry of prepared) {
      results[entry.index] = await this.settleBatchInput(entry, outcomes);
    }
    return results.map(
      (result) =>
        result ?? { outcome: 'error', error: new Error('No result for a batched price change') }
    );
  }

  private async applyOneByOne(
    inputs: readonly PriceChangeApplyInput[]
  ): Promise<PriceChangeBatchApplyResult[]> {
    const results: PriceChangeBatchApplyResult[] = [];
    for (const input of inputs) {
      results.push(await this.applyOneSafely(input));
    }
    return results;
  }

  private async applyOneSafely(input: PriceChangeApplyInput): Promise<PriceChangeBatchApplyResult> {
    try {
      return await this.applyPriceChange(input);
    } catch (error) {
      return { outcome: 'error', error };
    }
  }

  /** The marketplace adapter of `publishPrice`, when it also writes in batches. */
  private async resolveBatchAdapter(
    destinationConnectionId: string
  ): Promise<(OfferManagerPort & OfferFieldUpdater & OfferPriceBatchUpdater) | null> {
    try {
      if (!(await this.supportsBatchedApply(destinationConnectionId))) {
        return null;
      }
      const adapter = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
        destinationConnectionId,
        'OfferManager'
      );
      return isOfferFieldUpdater(adapter) && isOfferPriceBatchUpdater(adapter) ? adapter : null;
    } catch (error) {
      // The one-by-one path meets the same error per input and reports it there.
      this.logger.warn(
        `[price-change-apply] batch write unavailable for connection=${destinationConnectionId}; ` +
          `applying one by one: ${error instanceof Error ? error.message : String(error)}`
      );
      return null;
    }
  }

  private async prepareBatchInput(
    input: PriceChangeApplyInput,
    index: number
  ): Promise<{ prepared: PreparedBatchInput } | { result: PriceChangeBatchApplyResult }> {
    try {
      const start = await this.loadEpisode(input);
      if ('result' in start) {
        return { result: start.result };
      }
      const page = await this.offerMappings.findForVariant(
        input.destinationConnectionId,
        input.productVariantId
      );
      if (page.items.length === 0) {
        return {
          result: await this.terminal(input, noOfferMappingReason(input), input.episodeId),
        };
      }
      const amount = input.amount.toFixed(minorUnitExponentFor(input.currency));
      const offerIds = [...new Set(page.items.map((item) => item.externalId))];
      return {
        prepared: {
          index,
          input,
          episode: start.episode,
          items: offerIds.map((externalOfferId) => ({
            externalOfferId,
            price: { amount, currency: input.currency },
            idempotencyKey: priceApplyIdempotencyKey(input, externalOfferId),
          })),
        },
      };
    } catch (error) {
      return { result: { outcome: 'error', error } };
    }
  }

  /**
   * One batch call per round. An input lands one round after the last round
   * that holds any of its offers, so a repeated offer is written in input
   * order and every input is sent in one call.
   */
  private async sendPriceRounds(
    adapter: OfferPriceBatchUpdater,
    prepared: readonly PreparedBatchInput[]
  ): Promise<Map<PreparedBatchInput, BatchOfferOutcomes>> {
    const rounds: PreparedBatchInput[][] = [];
    const lastRound = new Map<string, number>();
    for (const entry of prepared) {
      const round =
        Math.max(-1, ...entry.items.map((item) => lastRound.get(item.externalOfferId) ?? -1)) + 1;
      (rounds[round] ??= []).push(entry);
      for (const item of entry.items) {
        lastRound.set(item.externalOfferId, round);
      }
    }

    const outcomes = new Map<PreparedBatchInput, BatchOfferOutcomes>();
    for (const round of rounds) {
      let answer: UpdateOfferPricesBatchResult | { error: unknown };
      try {
        answer = await adapter.updateOfferPricesBatch({
          items: round.flatMap((entry) => entry.items),
        });
      } catch (error) {
        answer = { error };
      }
      for (const entry of round) {
        outcomes.set(entry, toOfferOutcomes(entry, answer));
      }
    }
    return outcomes;
  }

  private async settleBatchInput(
    entry: PreparedBatchInput,
    outcomes: ReadonlyMap<PreparedBatchInput, BatchOfferOutcomes>
  ): Promise<PriceChangeBatchApplyResult> {
    const { input } = entry;
    const outcome = outcomes.get(entry);
    try {
      if (outcome === undefined) {
        throw new Error('The batched price write returned nothing for this change');
      }
      if ('error' in outcome) {
        return { outcome: 'error', error: outcome.error };
      }
      const { succeeded, frozen, failed } = outcome;
      if (failed.length > 0) {
        // One failed offer retries the whole change, as a throw from one
        // `updateOfferFields` would; the price is absolute, so a repeat is safe.
        const [first] = failed;
        return {
          outcome: 'error',
          error:
            first.cause ??
            new Error(
              `Price write failed for offer ${first.externalOfferId} on ` +
                `connection=${input.destinationConnectionId}: ${first.message ?? first.errorCode}`
            ),
        };
      }
      if (frozen.length > 0 && succeeded.length === 0) {
        return await this.terminal(
          input,
          frozenPriceReason(frozen, input.destinationConnectionId),
          input.episodeId
        );
      }
      if (frozen.length > 0) {
        this.logger.warn(partialFrozenMessage(input, succeeded, frozen));
      }
      return await this.finishApplied(input, entry.episode);
    } catch (error) {
      return { outcome: 'error', error };
    }
  }

  /**
   * Loads the episode an apply resolves, or the terminal result that ends the
   * apply before anything is written.
   */
  private async loadEpisode(
    input: PriceChangeApplyInput
  ): Promise<{ episode: PriceChangeEpisode | null } | { result: PriceChangeApplyResult }> {
    let episode: PriceChangeEpisode | null = null;
    if (input.episodeId) {
      episode = await this.episodes.findById(input.episodeId);
      if (!episode) {
        // Nothing to release — a claim needs a row, and there is none.
        return {
          result: await this.terminal(input, `Price-change episode not found: ${input.episodeId}`),
        };
      }
      if (input.claimedAt !== undefined && !this.holdsClaim(episode, input.claimedAt)) {
        // No episode id: the claim on the row, if any, is not this job's to release.
        return {
          result: await this.terminal(
            input,
            `episode ${input.episodeId} was decided again after this job was queued`
          ),
        };
      }
      // Defensive re-check (ADR-072 decision 8): a currency-mismatch block
      // must never retry 10x before dead-lettering — it can never succeed.
      // The detection service never enqueues a blocked pair, and #3145's
      // accept endpoint must refuse to enqueue one either, but this stays as
      // a belt-and-braces check against either drifting.
      if (episode.blockReason) {
        return {
          result: await this.terminal(
            input,
            `episode ${input.episodeId} carries blockReason=${episode.blockReason}`,
            input.episodeId
          ),
        };
      }
    }
    return { episode };
  }

  /** Everything after a successful write: the episode, the auto-applied log, the bulk progress. */
  private async finishApplied(
    input: PriceChangeApplyInput,
    episode: PriceChangeEpisode | null
  ): Promise<PriceChangeApplyResult> {
    const appliedAt = new Date();

    if (input.episodeId && episode) {
      const resolved = await this.episodes.resolve(
        input.episodeId,
        input.manualPriceOverride ? 'accepted-custom' : 'accepted',
        input.resolvedByUserId ?? null,
        input.manualPriceOverride ? input.amount : null,
        appliedAt
      );
      if (!resolved) {
        // Lost race (#3161 review, "at minimum stop discarding the
        // boolean"): another caller already resolved this episode — a
        // manual accept racing this job's own automatic-apply, or a crashed
        // prior attempt's retry landing after a peer's resolve. The price
        // was still published successfully above; there is nothing more to
        // reconcile here, so this is a warning, not a failure.
        this.logger.warn(
          `[price-change-apply] episode ${input.episodeId} was already resolved by the time this ` +
            `apply completed (concurrent resolution) — the price was published; leaving the ` +
            `existing resolution in place`
        );
      }
    }

    // The auto-applied log is a distinct, always-additive feed of "published
    // WITHOUT review" changes (#3144, ADR-072 decision 3) — orthogonal to
    // episode resolution. Discriminated on `input.automatic`, never on
    // `input.episodeId`: since #3159 the detection service unconditionally
    // opens/refreshes an episode before deciding whether to ALSO enqueue an
    // automatic apply, so `episodeId` is populated on every current apply
    // and can no longer distinguish "automatic" from "operator accepted via
    // the review queue" (#3145's future accept/edit endpoints resolve an
    // episode too, but must never write here).
    if (input.automatic) {
      await this.autoAppliedLog.record({
        productVariantId: input.productVariantId,
        destinationConnectionId: input.destinationConnectionId,
        sourceConnectionId: input.sourceConnectionId,
        // The REAL prior baseline, read off the episode this same detection
        // pass opened/refreshed — never fabricated as equal to `newAmount`
        // (#3161 review). `null` when the episode itself carries no
        // baseline (a brand-new mapping's first-ever detection, #3159) or
        // when — defensively — no episode exists at all for this apply.
        oldAmount: episode?.computedOldAmount ?? null,
        newAmount: input.amount,
        currency: input.currency,
        appliedAt,
      });
    }

    await this.advanceBulkProgress(input, 'succeeded');

    return { outcome: 'ok' };
  }

  /** An accepted episode still counts: that is this job's own earlier attempt being retried. */
  private holdsClaim(episode: PriceChangeEpisode, claimedAt: string): boolean {
    return (
      episode.resolution !== 'ignored' &&
      episode.claimedAt?.getTime() === new Date(claimedAt).getTime()
    );
  }

  private async terminal(
    input: PriceChangeApplyInput,
    reason: string,
    episodeId?: string
  ): Promise<PriceChangeApplyResult> {
    this.logger.warn(`[price-change-apply] refusing as a terminal business failure: ${reason}`);
    // Release the accept/edit/bulk-item claim this business failure would
    // otherwise leave standing forever (#3162 re-review, IMPORTANT):
    // `resolve()` is never called on this path (a `business_failure` is not
    // a resolution), so without this the episode stays `claimedAt`-set and
    // every future accept/edit/bulk-item on it answers `'in-flight'`
    // permanently. Best-effort — a failed release does not itself fail the
    // job, since the underlying publish already failed for its own reason.
    if (episodeId) {
      await this.episodes.releaseClaim(episodeId).catch((releaseError: unknown) => {
        this.logger.warn(
          `[price-change-apply] failed to release claim for episode ${episodeId} after a terminal business failure: ${(releaseError as Error).message}`
        );
      });
    }
    await this.advanceBulkProgress(input, 'failed');
    return { outcome: 'business_failure', reason };
  }

  /**
   * Publishes the amount via whichever capability the destination actually
   * has enabled — `OfferFieldUpdater.updateOfferFields` for a marketplace, or
   * a `ProductPublisher` re-publish for a shop.
   *
   * **Never resolves the branch by catching an exception (#3161 review,
   * BLOCKING).** `getCapabilityAdapter`'s failure modes are a superclass/
   * subclass pair — `CapabilityNotEnabledException extends
   * CapabilityNotSupportedException`, explicitly so a generic catch of the
   * super-type cannot tell "the adapter doesn't support this at all" apart
   * from "the operator simply hasn't enabled it on this connection" (see
   * that exception's own docblock). On WooCommerce's default configuration
   * `OfferManager` defaults OFF whenever `InventoryMaster` is also enabled,
   * so a caught-and-swallowed `CapabilityNotEnabledException` there was
   * silently misread as "this is a shop connection" — which happened to
   * work by accident, but the same swallow also hid a genuine
   * misconfiguration on a MARKETPLACE connection where the operator forgot
   * to enable `OfferManager`, and the marketplace/shop decision must not
   * depend on which one throws first.
   *
   * Instead: resolve `resolveAdapterMetadata` (metadata-only — constructs no
   * adapter, so it works even on a disabled connection, the #2353
   * `AuthorityStatusService` precedent) and cross it with the connection's
   * OWN `enabledCapabilities`, exactly mirroring what `getCapabilityAdapter`
   * checks internally — so by the time either branch calls
   * `getCapabilityAdapter`, both capability-support AND capability-enabled
   * are already known to hold.
   */
  private async publishPrice(input: PriceChangeApplyInput): Promise<void> {
    const connection = await this.connections.get(input.destinationConnectionId);
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });

    const hasOfferManager =
      metadata.supportedCapabilities.includes('OfferManager') &&
      connection.enabledCapabilities.includes('OfferManager');
    const hasProductPublisher =
      metadata.supportedCapabilities.includes('ProductPublisher') &&
      connection.enabledCapabilities.includes('ProductPublisher');

    if (hasOfferManager) {
      const adapter = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
        input.destinationConnectionId,
        'OfferManager'
      );
      // The adapter supporting/enabling `OfferManager` does not by itself
      // guarantee it implements the `OfferFieldUpdater` sub-capability
      // (WooCommerce's `OfferManager` adapter implements ONLY
      // `updateOfferQuantity`, no field updates at all). That used to be a
      // permanent throw here, but a connection may ALSO have `ProductPublisher`
      // enabled (#3524) — WooCommerce's manifest advertises both, and nothing
      // stops an operator enabling them together (the only documented
      // exclusivity is with `InventoryMaster`). Fall through to the
      // `ProductPublisher` branch instead of throwing immediately; only
      // refuse permanently once NEITHER path can apply the price.
      if (isOfferFieldUpdater(adapter)) {
        await this.publishToMarketplace(adapter, input);
        return;
      }
      if (hasProductPublisher) {
        await this.publishToShop(input);
        return;
      }
      throw new PriceChangeApplyPermanentError(
        `Adapter for connection ${input.destinationConnectionId} supports OfferManager but ` +
          `not the OfferFieldUpdater sub-capability (no updateOfferFields), and ProductPublisher ` +
          `is not enabled on this connection either`
      );
    }

    if (hasProductPublisher) {
      await this.publishToShop(input);
      return;
    }

    throw new PriceChangeApplyPermanentError(
      `Connection ${input.destinationConnectionId} has neither OfferManager nor ProductPublisher ` +
        `enabled (supported: ${metadata.supportedCapabilities.join(', ') || '<none>'}; ` +
        `enabled: ${connection.enabledCapabilities.join(', ') || '<none>'})`
    );
  }

  private async publishToMarketplace(
    adapter: OfferManagerPort & OfferFieldUpdater,
    input: PriceChangeApplyInput
  ): Promise<void> {
    const page = await this.offerMappings.findForVariant(
      input.destinationConnectionId,
      input.productVariantId
    );
    if (page.items.length === 0) {
      throw new PriceChangeApplyPermanentError(noOfferMappingReason(input));
    }

    // #3161 re-review, IMPORTANT — `toFixed(2)` hardcoded two minor units.
    // False for every zero-decimal currency (JPY, KRW, ...) and every
    // three/four-decimal one — the same defect `splitShippingAcrossRates`
    // (ADR-063 §5) exists to avoid, so this reads the identical shared table
    // rather than a second hardcoded assumption.
    const minorUnitExponent = minorUnitExponentFor(input.currency);
    const priceAmount = input.amount.toFixed(minorUnitExponent);

    const externalOfferIds = new Set(page.items.map((item) => item.externalId));
    const frozenOffers: string[] = [];
    const succeededOffers: string[] = [];
    for (const externalOfferId of externalOfferIds) {
      const report = await adapter.updateOfferFields({
        externalOfferId,
        fields: { price: { amount: priceAmount, currency: input.currency } },
        idempotencyKey: priceApplyIdempotencyKey(input, externalOfferId),
      });
      // #3161 review, IMPORTANT — a destination that DROPS the field it was
      // asked to change (a seller-frozen price, #988 / ADR-025 §4b) reports
      // it in `UpdateOfferFieldsReport.frozenFields` precisely so a caller
      // can tell "written" from "silently dropped" (the offer-field-updater
      // capability's own docblock). Ignoring the report and resolving the
      // episode/logging the apply as successful would record a write that
      // never happened.
      if (this.findFrozenPriceField(report)) {
        frozenOffers.push(externalOfferId);
      } else {
        succeededOffers.push(externalOfferId);
      }
    }

    if (frozenOffers.length === 0) {
      return;
    }

    if (succeededOffers.length === 0) {
      // Every mapped offer refused the write — nothing changed on the
      // channel, so this is a genuine total failure exactly as before.
      throw new PriceChangeApplyPermanentError(
        frozenPriceReason(frozenOffers, input.destinationConnectionId)
      );
    }

    // #3161 re-review, IMPORTANT — a PARTIAL write is not a total failure
    // (the #2593 "a failed product does not fail the page" rule, applied one
    // grain down): at least one mapped offer's price genuinely changed on
    // the channel, so resolving the whole episode as `business_failure`
    // would discard that real progress and send an operator to retry a
    // write that already partly landed — sequentially retrying an already-
    // applied idempotency key is a no-op, but the frozen offer(s) would fail
    // identically every time, so the episode would never resolve at all.
    // There is no per-offer slot on the episode or the auto-applied-log to
    // persist the frozen subset against today (out of scope for this pass);
    // a warning is the honest limit of what this call can report.
    this.logger.warn(partialFrozenMessage(input, succeededOffers, frozenOffers));
  }

  private findFrozenPriceField(report: UpdateOfferFieldsReport | void): boolean {
    if (!report) {
      return false;
    }
    return (report.frozenFields ?? []).some((entry) => entry.field === 'price');
  }

  private async publishToShop(input: PriceChangeApplyInput): Promise<void> {
    // #3161 review: passing only `{stock, status, price}` would leave
    // `destinationCategoryIds` / `parameters` / `content` all re-DERIVED by
    // the builder on every price-only change — re-provisioning the shop's
    // category tree, re-projecting attribute parameters, and overwriting
    // channel-specific content with the master description. Reuse whatever
    // the last successful publish for this (variant, connection) actually
    // sent, so a price-only apply stays a price-only write in practice.
    // For an adapter WITHOUT the `ShopProductPriceUpdater` sub-capability
    // (#3505) "send everything, but send the SAME everything" is the closest
    // the base port can get; one that has it skips all of this below.
    const previous = await this.listingRecords.findLatestByVariantAndConnection(
      input.productVariantId,
      input.destinationConnectionId
    );
    const snapshot = previous?.request;

    // #3161 re-review, IMPORTANT — this call carries an ABSOLUTE stock
    // quantity on a PRICE-only apply, and `executePublish` -> `publishProduct`
    // does not go through `InventorySyncService.updateOfferQuantities`, where
    // ADR-067/#2617's per-(connection, offer) lock and
    // `inventory.offerQuantity.observedAt` freshness mark live — so an
    // unguarded read-here/write-there race against a CONCURRENT
    // `inventory.propagateToMarketplaces` quantity write-back for the SAME
    // ShopProduct target could land an older quantity last (the exact
    // oversell ADR-067 exists to prevent). `publishToShopGuarded` below closes
    // that race for real (lock + freshness-guarded refusal, #3161 second
    // re-review) rather than merely logging it. The base port cannot carry
    // price WITHOUT stock (`ExecutePublishProductInput.stock` is required);
    // the optional `ShopProductPriceUpdater` sub-capability (#3505) closes
    // that gap for the adapters that implement it.
    //
    // What IS reachable without a port change: `InventorySyncService`'s shop
    // write-back branch keys its lock/cursor by the `ShopProduct` EXTERNAL
    // id under this same connection (its own docblock: "`offerId` also
    // carries a `ShopProduct` external id on the shop write-back branch").
    // Resolving that same external id here and taking the SAME lock +
    // cursor around a fresh read-then-write correctly serialises this
    // write against THAT specific writer — the concrete race this finding
    // names — even though it cannot (and does not claim to) guard against
    // every other `executePublish` caller (`shop.product.publish`, bulk
    // shop-publish), none of which touch this cursor either; that remains
    // the documented, wider, out-of-scope gap.
    const externalOfferId = await this.resolveShopProductExternalId(input);
    if (externalOfferId === null) {
      // #3161 round-3 review, IMPORTANT — a missing `ShopProduct` mapping
      // must be TERMINAL, not a fallthrough to an unguarded publish.
      // `executeShopPublish` -> `executePublish` -> `publishProduct` with
      // `externalProductId` unresolved makes `woocommerce-product-
      // publisher.adapter.ts` take its `isUpsert = false` branch and issue a
      // CREATE against the live storefront — this service cannot tell a
      // price-change re-publish from a genuine first publish, so a deleted
      // mapping must never be allowed to mint a brand-new listing as a side
      // effect of a price update. Not reachable from #3159 today (detection
      // only walks EXISTING `ShopProduct` mappings), but becomes reachable
      // the moment #3145's manual-accept endpoint enqueues for an episode
      // whose mapping was deleted in the meantime — refuse deterministically
      // (ADR-007) rather than silently creating a duplicate product.
      throw new PriceChangeApplyPermanentError(
        `No ShopProduct mapping found for variant=${input.productVariantId} on ` +
          `connection=${input.destinationConnectionId} — refusing to publish a price ` +
          `change against an unmapped shop product (would create a new product instead ` +
          `of updating the existing one)`
      );
    }

    // #3505 (G01-10) — the full publish below re-sends stock (and switches
    // stock management on) plus title/description, so on WooCommerce a price
    // change overwrote the shop's stock and content. An adapter that can write
    // the price alone takes that path: no stock is written, so neither the
    // ADR-067 lock nor the observation cursor is involved.
    const adapter = await this.integrationsService.getCapabilityAdapter<ShopProductManagerPort>(
      input.destinationConnectionId,
      'ProductPublisher'
    );
    if (isShopProductPriceUpdater(adapter)) {
      await this.publishShopPriceOnly(adapter, input, externalOfferId);
      return;
    }

    await this.publishToShopGuarded(input, snapshot, externalOfferId);
  }

  private async publishShopPriceOnly(
    adapter: ShopProductManagerPort & ShopProductPriceUpdater,
    input: PriceChangeApplyInput,
    externalProductId: string
  ): Promise<void> {
    const externalParentProductId = await this.resolveShopParentExternalId(input);
    const applyKeyPart = input.episodeId
      ? `episode:${input.episodeId}`
      : `amount:${input.amount}:${input.currency}`;
    try {
      await adapter.updateShopProductPrice({
        externalProductId,
        ...(externalParentProductId !== null ? { externalParentProductId } : {}),
        price: {
          amount: input.amount.toFixed(minorUnitExponentFor(input.currency)),
          currency: input.currency,
        },
        idempotencyKey: `pricing:apply:${input.productVariantId}:${input.destinationConnectionId}:${externalProductId}:${applyKeyPart}`,
      });
    } catch (error) {
      // Both are deterministic for this (product, price): the product is gone
      // shop-side, or the shop refused the write. Retrying the identical call
      // cannot change either, so they end as `business_failure` (ADR-007).
      // A deleted product is NOT re-created here — a price change must never
      // mint a listing (the round-3 rule `publishToShop` enforces above).
      if (
        error instanceof ProductPublishTargetNotFoundException ||
        error instanceof ProductPublishRejectedException
      ) {
        throw new PriceChangeApplyPermanentError(
          `Shop price update for variant=${input.productVariantId} on connection=` +
            `${input.destinationConnectionId} (product ${externalProductId}) failed: ${error.message}`
        );
      }
      throw error;
    }
  }

  /**
   * The parent of a grouped (multi-variant) publish, or `null` for a
   * standalone product. Same detection as `ShopStatusSyncService.readStatus`:
   * the variant's product has siblings AND a `ShopProduct` mapping keyed on
   * the product id exists — that mapping is the shared variable parent
   * `ProductPublishExecutionService` writes for a grouped publish (#1836).
   */
  private async resolveShopParentExternalId(input: PriceChangeApplyInput): Promise<string | null> {
    const variant = await this.productsService.getVariant(input.productVariantId);
    if (!variant) {
      return null;
    }
    const siblings = await this.productsService.getVariantsByProductId(variant.productId);
    if (siblings.length <= 1) {
      return null;
    }
    const mappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.ShopProduct,
      variant.productId
    );
    return mappings.find((m) => m.connectionId === input.destinationConnectionId)?.externalId ?? null;
  }

  private async publishToShopGuarded(
    input: PriceChangeApplyInput,
    snapshot: ShopPublishRequestSnapshot | null | undefined,
    externalOfferId: string
  ): Promise<void> {
    const lockKey = offerQuantityWriteLockKey(input.destinationConnectionId, externalOfferId);
    const token = await this.syncLock.acquire(lockKey, OFFER_QUANTITY_WRITE_LOCK_TTL_MS);
    if (token === null) {
      // A peer (the ordinary inventory quantity write-back, or a concurrent
      // apply of this same episode) holds the lock. Report contention —
      // never silently proceed unguarded, which is exactly the race this
      // guard exists to close — and let the runner defer this job
      // penalty-free (#2617 review): contention is the guard working, not
      // this job failing.
      throw new ContendedWriteError(
        `Another stock write for ShopProduct ${externalOfferId} on connection=` +
          `${input.destinationConnectionId} is in flight`,
        lockKey
      );
    }

    try {
      const stock = await this.resolveShopStock(input);
      const cursorKey = offerQuantityObservationCursorKey(externalOfferId);
      const observedAt = stock.observedAt;

      if (observedAt !== null) {
        const lastWritten = await this.syncCursors.getCursor(
          input.destinationConnectionId,
          cursorKey
        );
        if (!isWritableQuantityObservation(observedAt, lastWritten)) {
          // #3161 second re-review, IMPORTANT — publishing here would be
          // exactly the failure ADR-067 (#2617) exists to prevent: an older
          // quantity landing last and staying live on the channel until the
          // next master-side change (an oversell whenever the older number
          // is the higher one). ADR-067's own framing is that the guard
          // "must not be a way to leave a listing permanently stale", and the
          // mark advances only after a successful write precisely so a
          // refusal always means a newer quantity is already live — writing
          // past a false predicate inverts that guarantee. Refusing costs
          // only a deferred retry, never a lost price change: this is
          // exactly what `ContendedWriteError` + the penalty-free deferral
          // budget (#2613/#2617) exist for, and the runner requeues without
          // spending a retry attempt. `executeShopPublish` is deliberately
          // never reached on this branch.
          throw new ContendedWriteError(
            `Stock observation for ShopProduct ${externalOfferId} on connection=` +
              `${input.destinationConnectionId} is not newer than the last written mark ` +
              `(observed=${observedAt} lastWritten=${lastWritten ?? 'none'}) — refusing to ` +
              `publish a stale quantity alongside the price change; deferring instead`,
            cursorKey
          );
        }
      }

      await this.executeShopPublish(input, snapshot, stock);

      if (observedAt !== null) {
        const advanced = await this.syncCursors.advanceCursorIfNewer(
          input.destinationConnectionId,
          cursorKey,
          observedAt
        );
        if (!advanced) {
          this.logger.warn(
            `[price-change-apply] stock mark for ShopProduct ${externalOfferId} on connection=` +
              `${input.destinationConnectionId} was not moved (observed=${observedAt}): a newer ` +
              `observation is already marked`
          );
        }
      }
    } finally {
      await this.syncLock.release(lockKey, token);
    }
  }

  /**
   * `availableToPromise` — NEVER `totalAvailable` — and never defaulted to
   * `0` on `null` (#3161 review, BLOCKING). `totalAvailable` is not net of
   * OL's own published reservations (over-publishes); a `null` ATP means
   * "OpenLinker does not know", which must suppress the write, never stand
   * in for a real zero — writing `0` as an ABSOLUTE quantity is the #1689
   * pause primitive and would silently deactivate a live listing.
   * `AvailabilityUnknownError` is the exact exception both shipped
   * publishing consumers (`ProductPublishBuilderService`,
   * `OfferBuilderService`) throw for this state — it is explicitly
   * RETRYABLE (its own docblock), so it propagates uncaught here and the
   * runner retries once availability resolves.
   */
  private async resolveShopStock(
    input: PriceChangeApplyInput
  ): Promise<{ quantity: number; observedAt: string | null }> {
    const [availability] = await this.inventoryQuery.getAvailabilityByVariantIds([
      input.productVariantId,
    ]);
    if (!availability || availability.availableToPromise === null) {
      throw new AvailabilityUnknownError(input.destinationConnectionId, input.productVariantId);
    }
    return {
      quantity: availability.availableToPromise,
      observedAt: availability.stockUpdatedAt ? availability.stockUpdatedAt.toISOString() : null,
    };
  }

  private async resolveShopProductExternalId(input: PriceChangeApplyInput): Promise<string | null> {
    const mappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.ShopProduct,
      input.productVariantId
    );
    const forConnection = mappings.find((m) => m.connectionId === input.destinationConnectionId);
    return forConnection?.externalId ?? null;
  }

  private async executeShopPublish(
    input: PriceChangeApplyInput,
    snapshot: ShopPublishRequestSnapshot | null | undefined,
    stock: { quantity: number; observedAt: string | null }
  ): Promise<void> {
    // A price-change episode/automatic-apply only ever exists for an
    // ALREADY-mapped, already-live listing (the detection service walks
    // existing ShopProduct mappings) — so `status: 'published'` is the
    // correct re-publish target, not a guess.
    const result = await this.productPublishExecution.executePublish({
      internalVariantId: input.productVariantId,
      connectionId: input.destinationConnectionId,
      stock: stock.quantity,
      status: 'published',
      price: { amount: input.amount, currency: input.currency },
      destinationCategoryIds: snapshot?.destinationCategoryIds,
      content: snapshot?.content,
      commerce: snapshot?.commerce,
      parameters: snapshot?.parameters,
    });

    // `executePublish` already converts a terminal shop-side rejection
    // (builder validation, master-catalog misconfig, a `ProductPublishRejectedException`)
    // into a persisted `failed` `ListingCreationRecord` and resolves
    // NORMALLY rather than throwing (its own docblock) — so a
    // `business_failure` outcome here must be surfaced the same way,
    // through the SAME `PriceChangeApplyPermanentError` -> terminal path
    // every other structural condition in this service uses, rather than a
    // second, differently-shaped exit.
    if (result.outcome === 'business_failure') {
      const messages = (result.listingCreationRecord.errors ?? [])
        .map((e) => e.message)
        .join('; ');
      throw new PriceChangeApplyPermanentError(
        `Shop publish rejected for variant=${input.productVariantId} on connection=` +
          `${input.destinationConnectionId}: ${messages || 'no error detail reported'}`
      );
    }
  }

  private async advanceBulkProgress(
    input: PriceChangeApplyInput,
    outcome: 'succeeded' | 'failed'
  ): Promise<void> {
    if (!input.batchId) {
      return;
    }
    // The advancement gate keys on `(bulkBatchId, childId)` and enforces no
    // FK — reusing it for a price-change child (rather than a real
    // `OfferCreationRecord`) is exactly the "SAME mechanism" #3144 asks for.
    const childId =
      input.episodeId ?? `automatic:${input.productVariantId}:${input.destinationConnectionId}`;
    await this.bulkProgress.advanceBatchStatus(input.batchId, childId, outcome);
  }
}

/** One input of a batched apply, ready to send. */
interface PreparedBatchInput {
  readonly index: number;
  readonly input: PriceChangeApplyInput;
  readonly episode: PriceChangeEpisode | null;
  readonly items: readonly UpdateOfferPricesBatchItem[];
}

/** What the batch call said about the offers of one input, or why it said nothing. */
type BatchOfferOutcomes =
  | {
      readonly succeeded: string[];
      readonly frozen: string[];
      readonly failed: UpdateOfferPricesBatchResult['failed'];
    }
  | { readonly error: unknown };

function toOfferOutcomes(
  entry: PreparedBatchInput,
  answer: UpdateOfferPricesBatchResult | { error: unknown }
): BatchOfferOutcomes {
  if ('error' in answer) {
    return { error: answer.error };
  }
  const succeeded = new Set(answer.succeeded);
  const frozen = new Set(answer.frozen.map((item) => item.externalOfferId));
  const failed = new Map(answer.failed.map((item) => [item.externalOfferId, item]));
  const outcomes: { succeeded: string[]; frozen: string[]; failed: UpdateOfferPricesBatchResult['failed'] } =
    { succeeded: [], frozen: [], failed: [] };
  for (const { externalOfferId } of entry.items) {
    const failure = failed.get(externalOfferId);
    if (failure !== undefined) {
      outcomes.failed.push(failure);
    } else if (frozen.has(externalOfferId)) {
      outcomes.frozen.push(externalOfferId);
    } else if (succeeded.has(externalOfferId)) {
      outcomes.succeeded.push(externalOfferId);
    } else {
      // An adapter that forgot an item has not confirmed it.
      outcomes.failed.push({
        externalOfferId,
        errorCode: 'missing_from_result',
        message: 'The destination reported no outcome for this offer',
      });
    }
  }
  return outcomes;
}

/**
 * #3161 re-review, SUGGESTION — the key must be stable across a RETRY of the
 * same apply (so adapter-side dedup can fire) and DISTINCT from any earlier or
 * later apply for the same offer. `episodeId` is that identity for the
 * overwhelming majority of applies; the `amount:currency` fallback exists only
 * for the type's residual `episodeId?:` case and still varies with the actual
 * price rather than with wall-clock time. Namespaced `pricing:apply:` —
 * distinct from `PriceChangeDetectionService`'s own `pricing:episode:{id}:auto`
 * SYNC-JOB dedup key (a different layer, but kept textually unambiguous).
 */
function priceApplyIdempotencyKey(input: PriceChangeApplyInput, externalOfferId: string): string {
  const applyKeyPart = input.episodeId
    ? `episode:${input.episodeId}`
    : `amount:${input.amount}:${input.currency}`;
  return `pricing:apply:${input.productVariantId}:${input.destinationConnectionId}:${externalOfferId}:${applyKeyPart}`;
}

function noOfferMappingReason(input: PriceChangeApplyInput): string {
  return `No offer mapping found for variant=${input.productVariantId} on connection=${input.destinationConnectionId}`;
}

function frozenPriceReason(frozenOffers: readonly string[], connectionId: string): string {
  return (
    `Price frozen by the seller on the destination for offer(s) ` +
    `${frozenOffers.join(', ')} on connection=${connectionId} — the ` +
    `destination reported the price field as frozen and did not apply it`
  );
}

function partialFrozenMessage(
  input: PriceChangeApplyInput,
  succeededOffers: readonly string[],
  frozenOffers: readonly string[]
): string {
  return (
    `[price-change-apply] partial price write for variant=${input.productVariantId} on ` +
    `connection=${input.destinationConnectionId}: applied on ${succeededOffers.join(', ')}; ` +
    `seller-frozen (not applied) on ${frozenOffers.join(', ')}`
  );
}
