/**
 * InPost Von Halsky Offer Write Refused Exception
 *
 * OpenLinker refused to send an offer write, because InPost cannot apply it:
 * the offer is gone, closed or rejected, or the change is not supported. A
 * retry does not change that, so it is terminal.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
export const VonHalskyWriteRefusalValues = [
  'offer_not_found',
  'offer_closed',
  'offer_rejected',
  'price_not_valid',
  'content_not_valid',
  'tax_rate_not_supported',
] as const;
export type VonHalskyWriteRefusal = (typeof VonHalskyWriteRefusalValues)[number];

export class VonHalskyOfferWriteRefusedException extends Error {
  constructor(
    public readonly refusal: VonHalskyWriteRefusal,
    message: string,
  ) {
    super(message);
    this.name = 'VonHalskyOfferWriteRefusedException';
    Error.captureStackTrace(this, VonHalskyOfferWriteRefusedException);
  }
}
