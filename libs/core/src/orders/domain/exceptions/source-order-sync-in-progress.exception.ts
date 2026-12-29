/**
 * Source Order Sync In Progress Exception
 *
 * Thrown when a fetch of this order is already queued or running (#4458), so
 * a second job would only repeat it. Maps to 409.
 *
 * @module libs/core/src/orders/domain/exceptions
 */
export class SourceOrderSyncInProgressException extends Error {
  constructor(
    public readonly connectionId: string,
    public readonly externalOrderId: string,
    public readonly jobId: string
  ) {
    super(`Order ${externalOrderId} on connection ${connectionId} is already being fetched by job ${jobId}`);
    this.name = 'SourceOrderSyncInProgressException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, SourceOrderSyncInProgressException);
    }
  }
}
