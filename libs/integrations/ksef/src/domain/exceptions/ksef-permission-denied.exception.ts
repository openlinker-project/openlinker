/**
 * KSeF Permission Denied Exception
 *
 * Thrown for a KSeF `403` - an authorization decision where the authenticated
 * ksef-token lacks the permission the operation requires (e.g. an operator
 * generated a token WITHOUT the "wystawianie faktur" / invoice-issuance grant, or
 * with a narrower scope). Distinct from `KsefAuthenticationException` (a `401`
 * credential rejection): the credential IS valid, it just is not authorized for
 * this action - refreshing the token can never change that, so it is non-retryable.
 *
 * Extends `KsefApiException` so existing `instanceof KsefApiException` handling
 * (the client's non-retryable fast-fail, the connection tester's failure mapping)
 * keeps working unchanged, while callers that care can narrow to this type to
 * surface a least-privilege / missing-permission hint to the operator.
 *
 * The client asks for Problem Details errors (`X-Error-Format: problem-details`),
 * so `reasonCode` says why KSeF refused (`missing-permissions`, `ip-not-allowed`,
 * ...) and, for `missing-permissions`, `requiredAnyOfPermissions` names what the
 * operation needed. Either is absent when KSeF answered in another format. The
 * connection tester reads a token's own permissions up front (#4459); this
 * runtime 403 is the signal for an operation the tester does not cover.
 *
 * `responseBody` is diagnostics-only (inherited) - never logged above `debug`,
 * never carries credential material.
 *
 * @module libs/integrations/ksef/src/domain/exceptions
 */
import { KsefApiException } from './ksef-api.exception';

export class KsefPermissionDeniedException extends KsefApiException {
  constructor(
    message: string,
    responseBody?: string,
    url?: string,
    public readonly reasonCode?: string,
    public readonly requiredAnyOfPermissions?: string[],
  ) {
    super(message, 403, responseBody, url);
    this.name = 'KsefPermissionDeniedException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, KsefPermissionDeniedException);
    }
  }
}
