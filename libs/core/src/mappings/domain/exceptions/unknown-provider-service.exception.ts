/**
 * Unknown Provider Service Exception
 *
 * Thrown by `FulfillmentRoutingService.replaceRules` when a rule names a
 * `providerServiceId` its processor cannot honour (#4497): the id is not in the
 * processor's shipping-service catalog, or the processor exposes no catalog at
 * all. Refused at save time so a bad id never reaches a label purchase.
 *
 * @module libs/core/src/mappings/domain/exceptions
 */

export class UnknownProviderServiceException extends Error {
  constructor(
    public readonly sourceDeliveryMethodId: string,
    public readonly processorConnectionId: string,
    public readonly providerServiceId: string,
    reason: string,
  ) {
    super(
      `Invalid provider service '${providerServiceId}' for delivery method ` +
        `'${sourceDeliveryMethodId}' on processor ${processorConnectionId}: ${reason}`,
    );
    this.name = 'UnknownProviderServiceException';
    Error.captureStackTrace(this, this.constructor);
  }
}
