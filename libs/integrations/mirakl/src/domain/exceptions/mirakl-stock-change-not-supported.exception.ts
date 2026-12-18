/**
 * Mirakl Stock Change Not Supported Exception
 *
 * A stock adjustment that stopped before anything was queued: the offer has no
 * mapping, another change of the offer holds its lock, the current stock could
 * not be read, or this process has no write queue. Nothing reached Mirakl.
 *
 * Core cannot name a platform exception, so the shape carries the meaning: the
 * name ends in `NotSupported`, which the stock correction reads as a refusal
 * made before anything was written, and the adapter marks it request-not-sent
 * (`markRequestNotSent`), which the sale decrement and reversal read as safe to
 * retry. Any other throw from `adjustInventory` is recorded as an unknown
 * outcome and never retried.
 *
 * @module libs/integrations/mirakl/src/domain/exceptions
 */
export class MiraklStockChangeNotSupportedException extends Error {
  constructor(
    public readonly target: string,
    brand: string,
    reason: string,
    cause?: unknown
  ) {
    super(`${brand} stock of ${target} was not changed, nothing was queued: ${reason}`, { cause });
    this.name = 'MiraklStockChangeNotSupportedException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, MiraklStockChangeNotSupportedException);
    }
  }
}
