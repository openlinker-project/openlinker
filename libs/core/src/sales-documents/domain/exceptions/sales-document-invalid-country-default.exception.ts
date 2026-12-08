/**
 * Sales-Document Invalid Country Default Exception (#4507)
 *
 * Raised when a country's last row does not hold together: a `document` row
 * without a kind or a connection, an `inherit` / `hold` row that names one,
 * or `inherit` on `★ Rest of world`, which has nothing left to inherit from.
 * The HTTP layer answers it as a 400 naming `field` and `rule`.
 *
 * @module libs/core/src/sales-documents/domain/exceptions
 */
export const SalesDocumentCountryDefaultRuleValues = [
  'required-for-document',
  'not-allowed-for-mode',
  'inherit-not-allowed-for-rest-of-world',
] as const;
export type SalesDocumentCountryDefaultRule = (typeof SalesDocumentCountryDefaultRuleValues)[number];

export class SalesDocumentInvalidCountryDefaultException extends Error {
  constructor(
    public readonly field: 'mode' | 'documentKind' | 'connectionId',
    public readonly rule: SalesDocumentCountryDefaultRule,
  ) {
    super(`Sales-document country default: '${field}' breaks rule '${rule}'.`);
    this.name = 'SalesDocumentInvalidCountryDefaultException';
    Error.captureStackTrace(this, this.constructor);
  }
}
