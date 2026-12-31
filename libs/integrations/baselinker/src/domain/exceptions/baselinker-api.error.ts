/**
 * BaselinkerApiError
 *
 * Base answered and refused the call. Base reports a refusal in the BODY
 * (`status: ERROR`, `error_code`, `error_message`) with HTTP 200, so the HTTP
 * status alone says nothing. A non-2xx answer without such a body (a proxy, a
 * maintenance page) is this error too, with no `errorCode`.
 *
 * The token is never part of the message.
 *
 * @module libs/integrations/baselinker/src/domain/exceptions
 */

/** Upper bound on Base's own text echoed into a message. */
const MAX_DETAIL_LENGTH = 200;

/** Codes seen live (2026-12). Base publishes no list of them. */
const BAD_TOKEN = 'ERROR_BAD_TOKEN';
const ACCOUNT_BLOCKED = 'ERROR_USER_ACCOUNT_BLOCKED';
const UNKNOWN_CATALOGUE = 'ERROR_STORAGE_ID';
const DETERMINISTIC_CODES: ReadonlySet<string> = new Set([
  BAD_TOKEN,
  ACCOUNT_BLOCKED,
  UNKNOWN_CATALOGUE,
  'ERROR_UNKNOWN_METHOD',
  'ERROR_EMPTY_PRODUCTS',
]);

/**
 * How Base words an exceeded request limit was not verified: the code is matched
 * by its shape, so a wording this build has not seen still waits instead of
 * spending retry attempts.
 */
const THROTTLE_CODE = /BLOCK|LIMIT|TOO_MANY/i;
const THROTTLE_MESSAGE = /limit exceeded|too many requests|blocked until/i;

export class BaselinkerApiError extends Error {
  constructor(
    readonly method: string,
    readonly statusCode: number,
    readonly errorCode?: string,
    readonly errorDetail?: string,
  ) {
    super(buildMessage(method, statusCode, errorCode, errorDetail));
    this.name = 'BaselinkerApiError';
    Error.captureStackTrace(this, this.constructor);
  }

  /** Base does not accept the token: wrong, or replaced by a newer one. */
  isTokenRejected(): boolean {
    return this.errorCode === BAD_TOKEN;
  }

  /** Base blocked the whole account. Only its owner can lift that, in the Base panel. */
  isAccountBlocked(): boolean {
    return this.errorCode === ACCOUNT_BLOCKED;
  }

  /** The configured catalogue does not exist on this account. Never a product deletion. */
  isUnknownCatalogue(): boolean {
    return this.errorCode === UNKNOWN_CATALOGUE;
  }

  /** Never true for a blocked account, whose code has the shape of a limit too. */
  isThrottled(): boolean {
    return (
      !this.isAccountBlocked() &&
      (this.statusCode === 429 ||
        (this.errorCode !== undefined && THROTTLE_CODE.test(this.errorCode)) ||
        (this.errorDetail !== undefined && THROTTLE_MESSAGE.test(this.errorDetail)))
    );
  }

  isUnavailable(): boolean {
    return this.statusCode === 503;
  }

  /** The same call will be refused again, so a retry cannot help. */
  isDeterministic(): boolean {
    return this.errorCode !== undefined && DETERMINISTIC_CODES.has(this.errorCode);
  }
}

function buildMessage(
  method: string,
  statusCode: number,
  errorCode?: string,
  errorDetail?: string,
): string {
  const reason = [errorCode ?? `HTTP ${statusCode}`, errorDetail?.slice(0, MAX_DETAIL_LENGTH)]
    .filter((part) => part !== undefined && part.length > 0)
    .join(': ');
  const refusal = `Base refused ${method} (${reason})`;
  return errorCode === ACCOUNT_BLOCKED
    ? `Base has blocked this account. Unblock it in the Base panel. ${refusal}`
    : refusal;
}
