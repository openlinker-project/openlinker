/**
 * InPost Von Halsky Auth Failure Classifier
 *
 * Only rejected keys move a connection to `needs_reauth` (ADR-008). A missing
 * scope and a wrong organization also answer 403, but new keys would not fix
 * either.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { AuthFailureClassifierPort } from '@openlinker/core/sync';

import { VonHalskyAuthenticationException } from '../../domain/exceptions/vonhalsky-authentication.exception';
import { findInCauseChain } from '../../domain/policies/vonhalsky-cause-chain.policy';

export class VonHalskyAuthFailureClassifierAdapter implements AuthFailureClassifierPort {
  isCredentialRejected(cause: unknown): boolean {
    return findInCauseChain(cause, isRejectedLogin) !== null;
  }
}

function isRejectedLogin(error: unknown): error is VonHalskyAuthenticationException {
  return error instanceof VonHalskyAuthenticationException;
}
