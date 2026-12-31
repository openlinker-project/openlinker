/**
 * Base Auth Failure Classifier Adapter
 *
 * Only `ERROR_BAD_TOKEN` means the token was refused and moves the connection to
 * `needs_reauth`. A throttled account says nothing about the token.
 *
 * A blocked account does not either. Only a saved new token takes a connection out
 * of `needs_reauth`, and a new token does not unblock an account. The connection
 * stays active, so it reads again by itself once the account is unblocked.
 *
 * @module libs/integrations/baselinker/src/infrastructure/adapters
 * @implements {AuthFailureClassifierPort}
 */
import type { AuthFailureClassifierPort } from '@openlinker/core/sync';

import { BaselinkerApiError } from '../../domain/exceptions/baselinker-api.error';

export class BaselinkerAuthFailureClassifierAdapter implements AuthFailureClassifierPort {
  isCredentialRejected(cause: unknown): boolean {
    return cause instanceof BaselinkerApiError && cause.isTokenRejected();
  }
}
