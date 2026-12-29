/**
 * Base Auth Failure Classifier Adapter
 *
 * Only `ERROR_BAD_TOKEN` means the token was refused and moves the connection to
 * `needs_reauth`. A blocked or throttled account says nothing about the token.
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
