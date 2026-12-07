/**
 * Provider Service Catalog Unavailable Exception
 *
 * Thrown by `FulfillmentRoutingService.replaceRules` when a rule names a new or
 * changed `providerServiceId` and the processor's shipping-service catalog
 * cannot be read (provider down, token refused, refresh lock contended). Kept
 * distinct from `UnknownProviderServiceException`: the id may well be valid,
 * the provider just could not confirm it, so the save is worth retrying.
 *
 * @module libs/core/src/mappings/domain/exceptions
 */

export class ProviderServiceCatalogUnavailableException extends Error {
  constructor(
    public readonly sourceDeliveryMethodId: string,
    public readonly processorConnectionId: string,
    cause: unknown,
  ) {
    super(
      `Could not read the shipping-service catalog of processor ${processorConnectionId} ` +
        `to check delivery method '${sourceDeliveryMethodId}': ` +
        (cause instanceof Error ? cause.message : String(cause)),
    );
    this.name = 'ProviderServiceCatalogUnavailableException';
    Error.captureStackTrace(this, this.constructor);
  }
}
