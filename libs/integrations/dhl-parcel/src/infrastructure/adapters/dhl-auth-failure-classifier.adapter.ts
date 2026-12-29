/**
 * DHL Parcel Polska Auth Failure Classifier Adapter
 *
 * Implements `AuthFailureClassifierPort` (#819): a terminal job failure means
 * "re-authenticate this connection" only for `DhlUnauthorizedException`, which
 * the SOAP client raises for fault 100 (bad API key name / password) and an
 * HTTP 401/403. Every other fault is a business rejection, not a credential one.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters
 * @implements {AuthFailureClassifierPort}
 */
import type { AuthFailureClassifierPort } from '@openlinker/core/sync';
import { DhlUnauthorizedException } from '../../domain/exceptions/dhl-unauthorized.exception';

export class DhlAuthFailureClassifierAdapter implements AuthFailureClassifierPort {
  isCredentialRejected(cause: unknown): boolean {
    return cause instanceof DhlUnauthorizedException;
  }
}
