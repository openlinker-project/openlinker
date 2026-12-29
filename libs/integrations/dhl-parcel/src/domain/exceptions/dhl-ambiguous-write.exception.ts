/**
 * DHL Ambiguous Write Exception
 *
 * Thrown when a non-idempotent call (`createShipments`, `deleteShipments`)
 * fails on transport, so it may or may not have reached DHL. The client never
 * re-sends it (DHL does not deduplicate on `reference`), and
 * `DhlRetryClassifierAdapter` makes it terminal at the job level too: a job
 * re-run would reach `generateLabel` again whenever the reference lookup
 * cannot run during the same outage, and buy a second paid label.
 *
 * Extends `DhlNetworkException` so anything matching on that class still
 * reads it as a network failure.
 *
 * @module libs/integrations/dhl-parcel/src/domain/exceptions
 */
import type { WriteOutcomeUnknown } from '@openlinker/core/shipping';
import { DhlNetworkException } from './dhl-network.exception';

export class DhlAmbiguousWriteException extends DhlNetworkException implements WriteOutcomeUnknown {
  /** Core reads this as "the write may have been applied", never as a refusal. */
  readonly writeOutcomeUnknown = true as const;

  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = 'DhlAmbiguousWriteException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, DhlAmbiguousWriteException);
    }
  }
}
