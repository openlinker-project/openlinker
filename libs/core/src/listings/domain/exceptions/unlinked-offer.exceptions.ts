/**
 * Unlinked Offer Exceptions (#4749)
 *
 * @module libs/core/src/listings/domain/exceptions
 */
export const OfferLinkRefusalReasonValues = [
  'offer-not-found',
  'variant-not-found',
  'offer-already-linked',
] as const;

export type OfferLinkRefusalReason = (typeof OfferLinkRefusalReasonValues)[number];

/** A person asked to link an offer to a product and the link cannot be made. */
export class OfferLinkRefusedException extends Error {
  constructor(
    public readonly reason: OfferLinkRefusalReason,
    message: string
  ) {
    super(message);
    this.name = 'OfferLinkRefusedException';
    Error.captureStackTrace(this, this.constructor);
  }
}
