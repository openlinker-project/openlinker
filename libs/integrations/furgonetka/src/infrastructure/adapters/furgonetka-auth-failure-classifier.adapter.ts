/**
 * Furgonetka Auth Failure Classifier
 *
 * Only `FurgonetkaUnauthorizedException` means the credentials were rejected
 * (the token after a forced refresh, or `invalid_grant` on the refresh), so
 * only it moves the connection to `needs_reauth`. A company mismatch answers
 * the same HTTP 401 but is a config error that re-authorizing would not fix,
 * so it is deliberately not recognised here.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type { AuthFailureClassifierPort } from '@openlinker/core/sync';

import { FurgonetkaUnauthorizedException } from '../../domain/exceptions/furgonetka-unauthorized.exception';

export class FurgonetkaAuthFailureClassifierAdapter implements AuthFailureClassifierPort {
  isCredentialRejected(cause: unknown): boolean {
    return cause instanceof FurgonetkaUnauthorizedException;
  }
}
