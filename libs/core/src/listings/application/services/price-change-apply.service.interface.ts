/**
 * Price Change Apply Service Interface
 *
 * @module libs/core/src/listings/application/services
 */
import type {
  PriceChangeApplyInput,
  PriceChangeApplyResult,
  PriceChangeBatchApplyResult,
} from '../../domain/types/price-change-apply.types';

export interface IPriceChangeApplyService {
  /**
   * Apply one price change — whether it arrived via an accepted/edited
   * review-queue episode or directly from an `automatic`-mode detection
   * (#3143) — to whichever destination capability the connection actually
   * has enabled (marketplace `OfferManager` field update, or a shop
   * `ProductPublisher` re-publish).
   *
   * Resolves normally with `{outcome: 'business_failure'}` for a
   * deterministic, non-retryable condition (ADR-007) and throws for a
   * transient one. Advances the caller's bulk-batch progress (#3145/#3148)
   * itself when `input.batchId` is present, so a worker handler never has to
   * remember to do so on every exit path.
   */
  applyPriceChange(input: PriceChangeApplyInput): Promise<PriceChangeApplyResult>;

  /**
   * True when the destination declares `OfferPriceBatchUpdater` and has
   * `OfferManager` enabled (#4764). Reads metadata only, so a caller may ask
   * once per job before it gathers more applies for one call.
   */
  supportsBatchedApply(destinationConnectionId: string): Promise<boolean>;

  /**
   * Applies many price changes of one destination with as few price writes as
   * the destination allows (#4764). The results are in input order, and each
   * follows the rules of `applyPriceChange`. Never throws: a throw for one
   * input is returned as its `error`. Without a batch price write on the
   * destination, it is one `applyPriceChange` per input.
   */
  applyPriceChanges(
    inputs: readonly PriceChangeApplyInput[]
  ): Promise<PriceChangeBatchApplyResult[]>;
}
