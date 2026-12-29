/**
 * Additional Label Refused Exception
 *
 * One more label for an order (#4467) cannot be bought, for a reason the
 * operator can act on. Raised BEFORE anything is cancelled or bought, so it
 * always means "nothing changed". Terminal: retrying the same request gets the
 * same answer.
 *
 * @module libs/core/src/shipping/domain/exceptions
 */

export const AdditionalLabelRefusalValues = [
  /** The order has no live label yet; the ordinary "Generate label" applies. */
  'no-existing-label',
  /** `replacesShipmentId` is missing, unknown, or not a live label of this order. */
  'replaced-label-not-found',
  /** The carrier of the label being replaced cannot cancel labels. */
  'replacement-not-supported',
  /** The chosen connection cannot issue labels. */
  'connection-not-a-carrier',
] as const;
export type AdditionalLabelRefusal = (typeof AdditionalLabelRefusalValues)[number];

export class AdditionalLabelRefusedException extends Error {
  constructor(
    public readonly orderId: string,
    public readonly refusal: AdditionalLabelRefusal,
    detail: string,
  ) {
    super(`Cannot add a label to order ${orderId}: ${detail}`);
    this.name = 'AdditionalLabelRefusedException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AdditionalLabelRefusedException);
    }
  }
}
