/**
 * Label Purchase Unsettled Exception
 *
 * Raised by `ShipmentDispatchService` for an unattended dispatch
 * (`ShipmentDispatchInput.unattended`) when an earlier purchase for the order
 * may have gone through and the carrier has not confirmed a label for it. The
 * service buys nothing in that state: the label may already exist and be paid for.
 *
 * `lookupFailed` says which answer is missing. `true`: the carrier could not be
 * asked, so asking again later is worth it. `false`: asking again changes
 * nothing (no reference lookup, no match, or the parcel now goes elsewhere), so
 * a person has to decide.
 *
 * @module libs/core/src/shipping/domain/exceptions
 */
import type { WriteOutcomeUnknown } from '../types/write-outcome-unknown.types';

export class LabelPurchaseUnsettledException extends Error implements WriteOutcomeUnknown {
  readonly writeOutcomeUnknown = true as const;

  constructor(
    public readonly orderId: string,
    public readonly shipmentId: string,
    public readonly lookupFailed: boolean,
    public readonly lookupError?: Error
  ) {
    super(
      `An earlier label purchase for order ${orderId} (shipment ${shipmentId}) has an unknown ` +
        `outcome and ${lookupFailed ? 'the carrier could not be asked about it' : 'the carrier did not confirm it'}; ` +
        'no new label was bought'
    );
    this.name = 'LabelPurchaseUnsettledException';
    Error.captureStackTrace(this, this.constructor);
  }
}
