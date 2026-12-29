/**
 * Furgonetka Company Mismatch Exception
 *
 * The API answered 401 `access_denied` "Error company authentication": the
 * `X-Company-Id` sent from `config.companyId` names a company the user does not
 * belong to. The token is fine, so this is a CONFIGURATION error - it must not
 * flip the connection to `needs_reauth` (re-authorizing would not change the
 * config) and must not spend a token refresh. Deliberately NOT a subclass of
 * `FurgonetkaUnauthorizedException`.
 *
 * @module libs/integrations/furgonetka/src/domain/exceptions
 */
export class FurgonetkaCompanyMismatchException extends Error {
  constructor(
    public readonly companyId: number | null,
    public readonly connectionId?: string,
  ) {
    super(
      `Furgonetka refused company ${companyId ?? '(none)'}: the account behind this connection does not ` +
        'belong to that company - correct companyId in the connection settings',
    );
    this.name = 'FurgonetkaCompanyMismatchException';
    Error.captureStackTrace(this, FurgonetkaCompanyMismatchException);
  }
}
