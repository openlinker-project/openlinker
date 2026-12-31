/**
 * Offer Price Batch Update Types (#4764)
 *
 * The command and the result of `OfferPriceBatchUpdater.updateOfferPricesBatch`:
 * the price of many offers on one destination in as few calls as the
 * destination allows.
 *
 * @module libs/core/src/listings/domain/types
 */
import type { FrozenOfferField } from './offer-fields-update.types';

export interface UpdateOfferPricesBatchItem {
  externalOfferId: string;
  /** The same shape as `UpdateOfferFieldsCommand.fields.price`. */
  price: { amount: string; currency: string };
  /** Stable across a retry of the same price change, distinct for another one. */
  idempotencyKey: string;
}

export interface UpdateOfferPricesBatchCommand {
  /** One offer at most once. The caller splits repeated offers into separate calls. */
  items: readonly UpdateOfferPricesBatchItem[];
}

export interface UpdateOfferPricesBatchFailure {
  externalOfferId: string;
  errorCode: string;
  message?: string;
  /**
   * The original exception, for the runner's per-platform retry classifier.
   * Core never inspects it.
   */
  cause?: Error;
}

export interface UpdateOfferPricesBatchFrozen extends Omit<FrozenOfferField, 'field'> {
  externalOfferId: string;
}

/**
 * Every item ends in exactly one list. `succeeded` means that the destination
 * accepted the price. A destination that applies a batch later can still
 * settle it by its own read-back, the same narrowing as an asynchronous
 * quantity write (#2621).
 */
export interface UpdateOfferPricesBatchResult {
  succeeded: string[];
  /** The destination kept its own price and did not apply this one. */
  frozen: UpdateOfferPricesBatchFrozen[];
  failed: UpdateOfferPricesBatchFailure[];
}
