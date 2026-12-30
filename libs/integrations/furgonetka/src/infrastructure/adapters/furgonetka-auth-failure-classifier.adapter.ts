/**
 * Furgonetka Auth Failure Classifier
 *
 * Only `FurgonetkaUnauthorizedException` means the credentials were rejected
 * (the token after a forced refresh, or `invalid_grant` on the refresh), so
 * only it moves the connection to `needs_reauth`. A company mismatch answers
 * the same HTTP 401 but is a config error that re-authorizing would not fix,
 * so it is deliberately not recognised here.
 *
 * The job runner asks this classifier only about an error that
 * `FurgonetkaRetryClassifierAdapter` calls terminal, so the two must agree on
 * the exception and both read the `cause` chain.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type { AuthFailureClassifierPort } from '@openlinker/core/sync';

import { FurgonetkaUnauthorizedException } from '../../domain/exceptions/furgonetka-unauthorized.exception';
import { firstInCauseChain } from '../../domain/policies/furgonetka-cause-chain.policy';

export class FurgonetkaAuthFailureClassifierAdapter implements AuthFailureClassifierPort {
  isCredentialRejected(cause: unknown): boolean {
    return (
      firstInCauseChain(cause, (error) => (error instanceof FurgonetkaUnauthorizedException ? true : null)) ?? false
    );
  }
}
