/**
 * Carrier Does Not Link Parcels Exception
 *
 * Thrown by `FulfillmentRoutingService.replaceRules` when a new or changed rule
 * sends a delivery method that only the sales channel's own carrier can
 * deliver (an InPost locker) to a carrier whose labels the channel does not
 * link (#4739). Such a parcel cannot reach the buyer, so the rule is refused
 * before anything is written. A broker is never refused.
 *
 * @module libs/core/src/mappings/domain/exceptions
 */

export class CarrierDoesNotLinkParcelsException extends Error {
  constructor(
    public readonly sourceDeliveryMethodId: string,
    public readonly processorConnectionId: string,
  ) {
    super(
      `Delivery method '${sourceDeliveryMethodId}' can only be delivered by a carrier whose ` +
        `labels the sales channel links; processor ${processorConnectionId} is another carrier`,
    );
    this.name = 'CarrierDoesNotLinkParcelsException';
    Error.captureStackTrace(this, this.constructor);
  }
}
