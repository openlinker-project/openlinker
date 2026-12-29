/**
 * InPost Von Halsky Ambiguous Write Exception
 *
 * A write that the caller did not mark as repeatable got a 5xx, or no answer,
 * so InPost may have applied it. InPost has no idempotency key: a second offer
 * create leaves a second offer, and a second refund pays twice. The retry
 * classifier makes this terminal. The caller reads back before it writes again.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
import { VonHalskyNetworkException } from './vonhalsky-network.exception';

export class VonHalskyAmbiguousWriteException extends VonHalskyNetworkException {
  constructor(
    message: string,
    /** Null when no answer came. */
    public readonly statusCode: number | null,
    timedOut = false,
    cause?: unknown,
  ) {
    super(message, timedOut, cause);
    this.name = 'VonHalskyAmbiguousWriteException';
  }
}
