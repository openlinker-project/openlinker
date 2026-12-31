/**
 * Offer Price Batch Updater Capability (#4764)
 *
 * Optional sub-capability of `OfferManagerPort`, beside `OfferFieldUpdater`.
 * An adapter whose destination writes the price of many offers in one call
 * declares `implements OfferPriceBatchUpdater`. Core probes the method at
 * runtime and falls back to one `updateOfferFields` per offer when it is
 * absent, so every other plugin keeps its single writes.
 *
 * The method never throws for one offer: each item ends in `succeeded`,
 * `frozen` or `failed`. A throw means that no item was written.
 *
 * See `offer-lister.capability.ts` for the shared naming convention.
 *
 * @module libs/core/src/listings/domain/ports/capabilities
 */
import type {
  UpdateOfferPricesBatchCommand,
  UpdateOfferPricesBatchResult,
} from '../../types/offer-price-batch-update.types';
import type { OfferManagerPort } from '../offer-manager.port';

export interface OfferPriceBatchUpdater {
  updateOfferPricesBatch(cmd: UpdateOfferPricesBatchCommand): Promise<UpdateOfferPricesBatchResult>;
}

export function isOfferPriceBatchUpdater(
  adapter: OfferManagerPort
): adapter is OfferManagerPort & OfferPriceBatchUpdater {
  return typeof (adapter as Partial<OfferPriceBatchUpdater>).updateOfferPricesBatch === 'function';
}
