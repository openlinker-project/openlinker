/**
 * Furgonetka Ambiguous Write Exception
 *
 * A write that is not safe to repeat (a POST or PUT the caller did not mark
 * idempotent - creating a package, ordering it, which is paid from the account
 * balance) failed with a 5xx or without an answer, so it MAY have committed.
 * The retry classifier makes it terminal: the job runner must not re-send it.
 * The caller resumes by reading back (a command uuid, a package reference).
 *
 * @module libs/integrations/furgonetka/src/domain/exceptions
 */
import type { WriteOutcomeUnknown } from '@openlinker/core/shipping';
import { FurgonetkaNetworkException } from './furgonetka-network.exception';

export class FurgonetkaAmbiguousWriteException
  extends FurgonetkaNetworkException
  implements WriteOutcomeUnknown
{
  /** Core reads this as "the write may have been applied", never as a refusal. */
  readonly writeOutcomeUnknown = true as const;

  constructor(
    message: string,
    public readonly method: string,
    public readonly path: string,
    public readonly statusCode: number | null,
    cause?: unknown,
  ) {
    super(message, cause);
    this.name = 'FurgonetkaAmbiguousWriteException';
  }
}
