/**
 * InPost Auth Failure Classifier Adapter
 *
 * Implements `AuthFailureClassifierPort` (#819) for InPost — answers the
 * `SyncJobRunner`'s "does this terminal failure mean the connection's
 * credentials were rejected (re-authentication required)?" question for InPost's
 * exception hierarchy. Self-registered by the InPost plugin's `register(host)`
 * against `AuthFailureClassifierRegistryService`.
 *
 * Credential-rejection (return `true`):
 *   - `InpostUnauthorizedException` — thrown by the single ShipX HTTP client on
 *     a non-retryable `401 unauthorized` (bad/expired API token). It extends
 *     the core `ShippingProviderAuthException` (#1102), so this covers every
 *     InPost path.
 *
 * Everything else (return `false`):
 *   - `InpostForbiddenException` (403): the token works but lacks access to the
 *     resource; a new token would not fix it, so no `needs_reauth` (#4459),
 *   - `ShippingProviderRejectionException` (deterministic 4xx / field-validation
 *     rejects — a business problem, not a credential one),
 *   - `InpostNetworkException` (retryable transport), unknown errors.
 *
 * @module libs/integrations/inpost/src/infrastructure/adapters
 * @implements {AuthFailureClassifierPort}
 */
import type { AuthFailureClassifierPort } from '@openlinker/core/sync';
import { InpostUnauthorizedException } from '../../domain/exceptions/inpost-unauthorized.exception';
import { InpostForbiddenException } from '../../domain/exceptions/inpost-forbidden.exception';

export class InpostAuthFailureClassifierAdapter implements AuthFailureClassifierPort {
  isCredentialRejected(cause: unknown): boolean {
    return cause instanceof InpostUnauthorizedException && !(cause instanceof InpostForbiddenException);
  }
}
