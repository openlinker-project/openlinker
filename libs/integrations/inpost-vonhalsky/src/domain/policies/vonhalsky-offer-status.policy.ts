/**
 * InPost Von Halsky Offer Status Policy
 *
 * Maps an offer onto OpenLinker's neutral status. The listings page puts an
 * `inactive` offer with messages in the "Invalid" group, so a sold-out offer
 * must never carry one.
 *
 * | InPost | OpenLinker |
 * |---|---|
 * | `PENDING`, no errors | `activating` |
 * | `PENDING` with errors | `inactive`, with the errors |
 * | `PUBLISHED` | `active` |
 * | `SOLDOUT` | `inactive`, no errors |
 * | `CLOSED` | `ended` |
 * | `REJECTED` | `inactive`, with the reasons |
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { CreateOfferValidationError, OfferStatusReadResult } from '@openlinker/core/listings';

import type { VonHalskyOffer } from '../types/vonhalsky-offer.types';

type OfferStatus = Pick<OfferStatusReadResult, 'publicationStatus' | 'validationErrors'>;

const REJECTED_WITHOUT_REASON = 'InPost rejected this offer and gave no reason';

export function mapVonHalskyOfferStatus(offer: VonHalskyOffer): OfferStatus {
  switch (offer.status) {
    case 'PUBLISHED':
      return { publicationStatus: 'active', validationErrors: [] };
    case 'PENDING':
      return offer.validationErrors.length === 0
        ? { publicationStatus: 'activating', validationErrors: [] }
        : { publicationStatus: 'inactive', validationErrors: offer.validationErrors.map(toError) };
    case 'CLOSED':
      return { publicationStatus: 'ended', validationErrors: [] };
    case 'REJECTED': {
      const reasons = offer.rejectionReasons.length > 0 ? offer.rejectionReasons : [REJECTED_WITHOUT_REASON];
      return {
        publicationStatus: 'inactive',
        validationErrors: reasons.map((message) => ({ code: 'REJECTED', message })),
      };
    }
    default:
      // `SOLDOUT`, and any status that InPost adds later.
      return { publicationStatus: 'inactive', validationErrors: [] };
  }
}

function toError({ code, message }: VonHalskyOffer['validationErrors'][number]): CreateOfferValidationError {
  return { code, message: message ?? `InPost reports the error ${code}` };
}
