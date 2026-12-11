/**
 * Replacement Cancel Failed Exception
 *
 * A replacement label (#4467) is bought only after the carrier cancelled the
 * old one. The carrier refused or could not be reached, so NO new label was
 * bought and the old one stays as it was. A carrier that already holds the
 * parcel typically refuses; a network failure may be worth a retry.
 *
 * The old row may be flagged `voidInDoubtAt` by the cancellation service when
 * the carrier's answer is unknown. The caller may repeat the request with
 * `proceedIfNotCancelled` to buy the new label anyway.
 *
 * @module libs/core/src/shipping/domain/exceptions
 */

export class ReplacementCancelFailedException extends Error {
  constructor(
    public readonly orderId: string,
    public readonly replacedShipmentId: string,
    public readonly causeMessage: string,
  ) {
    super(
      `The carrier did not cancel label ${replacedShipmentId} of order ${orderId}, so no ` +
        `replacement was bought: ${causeMessage}`,
    );
    this.name = 'ReplacementCancelFailedException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, ReplacementCancelFailedException);
    }
  }
}
