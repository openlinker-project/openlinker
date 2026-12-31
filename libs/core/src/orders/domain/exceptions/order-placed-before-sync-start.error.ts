/**
 * Order Placed Before Sync Start Error
 *
 * Raised when ingestion skips an order because the source placed it before the
 * connection's "orders placed from" floor (#4776) and OpenLinker does not hold
 * it yet. The skip is deliberate, not a failure: the order sync job reports it
 * as an `ok` outcome with its own reason, so the operator can see which orders
 * were left to the system that handled them before.
 *
 * @module libs/core/src/orders/domain/exceptions
 */
export class OrderPlacedBeforeSyncStartError extends Error {
  constructor(
    public readonly connectionId: string,
    public readonly externalOrderId: string,
    public readonly placedAt: string,
    public readonly placedFrom: Date
  ) {
    super(
      `Order ${externalOrderId} was placed at ${placedAt}, before the connection's floor ` +
        `${placedFrom.toISOString()}; it is not imported (connection: ${connectionId})`
    );
    this.name = 'OrderPlacedBeforeSyncStartError';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, OrderPlacedBeforeSyncStartError);
    }
  }
}
