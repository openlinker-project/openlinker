/**
 * Assert a Sales-Document Country Default Holds Together (#4507)
 *
 * The country's last row: `document` needs a kind and a connection, `inherit`
 * and `hold` name neither, and Rest of world (`*`) cannot `inherit` - it has
 * nothing left to inherit from. Pure; one rule for the write and the preview.
 *
 * @module libs/core/src/sales-documents/domain/domain-services
 */
import { SalesDocumentInvalidCountryDefaultException } from '../exceptions/sales-document-invalid-country-default.exception';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../types/sales-document-order-facts.types';
import type { SalesDocumentCountryDefaultInput } from '../types/sales-document-rule-write.types';

/**
 * The last row's pairing rule (#4507), checked before the write so a bad
 * combination is a 400 naming the field rather than a CHECK violation (500).
 */
export function assertSalesDocumentCountryDefaultHoldsTogether(input: SalesDocumentCountryDefaultInput): void {
  const mode = input.mode ?? 'document';
  const hasKind = input.documentKind !== undefined && input.documentKind !== null;
  const hasConnection = input.connectionId !== undefined && input.connectionId !== null;
  if (mode === 'document') {
    if (!hasKind) throw new SalesDocumentInvalidCountryDefaultException('documentKind', 'required-for-document');
    if (!hasConnection) {
      throw new SalesDocumentInvalidCountryDefaultException('connectionId', 'required-for-document');
    }
    return;
  }
  if (hasKind) throw new SalesDocumentInvalidCountryDefaultException('documentKind', 'not-allowed-for-mode');
  if (hasConnection) throw new SalesDocumentInvalidCountryDefaultException('connectionId', 'not-allowed-for-mode');
  if (mode === 'inherit' && input.country === SALES_DOCUMENT_REST_OF_WORLD_COUNTRY) {
    throw new SalesDocumentInvalidCountryDefaultException('mode', 'inherit-not-allowed-for-rest-of-world');
  }
}
