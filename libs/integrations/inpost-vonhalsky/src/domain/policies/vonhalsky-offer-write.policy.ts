/**
 * InPost Von Halsky Offer Write Policy
 *
 * What must be true of an offer before OpenLinker writes its stock or price.
 * Each check throws, so a caller cannot forget the answer.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import { VonHalskyOfferWriteRefusedException } from '../exceptions/vonhalsky-offer-write-refused.exception';
import { VonHalskyUnreadableAnswerException } from '../exceptions/vonhalsky-unreadable-answer.exception';
import type { VonHalskyOffer } from '../types/vonhalsky-offer.types';

export const VONHALSKY_CURRENCY = 'PLN';
const MIN_PRICE = 0.01;
const MAX_PRICE = 999_999.99;
/** At most two decimals that count, so no rounding is needed. */
const PRICE_AMOUNT = /^\d+(?:\.\d{1,2}0*)?$/;

/** `offer` is null when InPost has no offer with this id. */
export function requireWritableVonHalskyOffer(
  offerId: string,
  offer: VonHalskyOffer | null,
): VonHalskyOffer {
  if (offer === null) {
    throw new VonHalskyOfferWriteRefusedException(
      'offer_not_found',
      `InPost Von Halsky has no offer ${offerId}. Nothing was written`,
    );
  }
  if (offer.status === 'CLOSED') {
    throw new VonHalskyOfferWriteRefusedException(
      'offer_closed',
      `The InPost Von Halsky offer ${offerId} is closed. Nothing was written`,
    );
  }
  if (offer.status === 'REJECTED') {
    throw new VonHalskyOfferWriteRefusedException(
      'offer_rejected',
      `InPost Von Halsky rejected the offer ${offerId}. Nothing was written`,
    );
  }
  return offer;
}

/** InPost refuses a quantity without a unit, and a guess could change the offer. */
export function requireVonHalskyStockUnit(offer: VonHalskyOffer): string {
  if (offer.stockUnit === null) {
    throw new VonHalskyUnreadableAnswerException(`the offer ${offer.id} has no stock unit`);
  }
  return offer.stockUnit;
}

/** The gross amount for InPost. A third decimal is refused: rounding would change the price without a trace. */
export function readVonHalskyPriceAmount(price: { amount: string; currency: string }): number {
  if (price.currency !== VONHALSKY_CURRENCY) {
    throw new VonHalskyOfferWriteRefusedException(
      'price_not_valid',
      `InPost Von Halsky sells in ${VONHALSKY_CURRENCY} only, and this price is in ${price.currency}`,
    );
  }
  const text = price.amount.trim();
  const amount = Number(text);
  if (!PRICE_AMOUNT.test(text) || amount < MIN_PRICE || amount > MAX_PRICE) {
    throw new VonHalskyOfferWriteRefusedException(
      'price_not_valid',
      `InPost Von Halsky does not accept the price "${price.amount}". ` +
        `It must be from ${MIN_PRICE} to ${MAX_PRICE}, with at most two decimals`,
    );
  }
  return amount;
}
