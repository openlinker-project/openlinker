/**
 * Courier Pickup Exceptions (#831)
 *
 * Refusals OpenLinker makes itself, before or instead of asking a carrier.
 * A carrier's own "no" stays a `ShippingProviderRejectionException` (502).
 *
 * @module libs/core/src/shipping/domain/exceptions
 */

/** The carrier integration cannot book a courier (API 422). */
export class PickupSchedulingNotSupportedException extends Error {
  constructor(public readonly connectionId: string) {
    super(`Connection ${connectionId} cannot book a courier pickup`);
    this.name = 'PickupSchedulingNotSupportedException';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The carrier offers no way to call a booked visit off (API 422). */
export class PickupCancellationNotSupportedException extends Error {
  constructor(public readonly connectionId: string) {
    super(`Connection ${connectionId} cannot cancel a courier pickup`);
    this.name = 'PickupCancellationNotSupportedException';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** One of the parcels is already on a live pickup (API 409). */
export class ShipmentAlreadyInPickupException extends Error {
  constructor(public readonly shipmentIds: readonly string[]) {
    super(`Shipments already have a courier pickup: ${shipmentIds.join(', ')}`);
    this.name = 'ShipmentAlreadyInPickupException';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The batch cannot be one courier visit (API 400). */
export class InvalidPickupBatchException extends Error {
  constructor(public readonly reason: string) {
    super(`Cannot book a courier pickup: ${reason}`);
    this.name = 'InvalidPickupBatchException';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** No such pickup, or it is in a state that forbids the action (API 404 / 409). */
export class CourierPickupNotFoundException extends Error {
  constructor(public readonly pickupId: string) {
    super(`Courier pickup not found: ${pickupId}`);
    this.name = 'CourierPickupNotFoundException';
    Error.captureStackTrace(this, this.constructor);
  }
}
