/**
 * InPost Von Halsky Write Refusal Policy
 *
 * Tells a write that certainly did nothing from a write with an unknown result.
 * InPost has no idempotency key, so the difference decides whether a refund may
 * be sent again. In doubt the answer is null, never a refusal.
 *
 * Certain: InPost refused the request (4xx), refused the login or the rights,
 * or the request never left OpenLinker. Not certain: a lost answer, a 5xx, a
 * 408 and an answer that cannot be read.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import { VonHalskyAmbiguousWriteException } from '../exceptions/vonhalsky-ambiguous-write.exception';
import { VonHalskyApiException } from '../exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../exceptions/vonhalsky-authentication.exception';
import { VonHalskyMissingScopeException } from '../exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyNetworkException } from '../exceptions/vonhalsky-network.exception';
import { VonHalskyOrganizationAccessException } from '../exceptions/vonhalsky-organization-access.exception';

const REQUEST_TIMEOUT = 408;

/** What to tell the operator, or null when the write may have been applied. */
export function describeVonHalskyWriteRefusal(error: unknown): string | null {
  if (error instanceof VonHalskyAmbiguousWriteException) {
    return null;
  }
  if (error instanceof VonHalskyApiException) {
    const refused =
      error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== REQUEST_TIMEOUT;
    return refused ? error.message : null;
  }
  return error instanceof VonHalskyAuthenticationException ||
    error instanceof VonHalskyMissingScopeException ||
    error instanceof VonHalskyOrganizationAccessException ||
    error instanceof VonHalskyNetworkException
    ? error.message
    : null;
}
