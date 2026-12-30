/**
 * Account Issuers (ADR-093)
 *
 * The selling account's choice of who issues its documents, as the rule engine
 * reads it. Used by the gate that issues and by the screens that say what it
 * will do.
 *
 * @module libs/core/src/invoicing/domain
 */
import type { FirmScope } from '@openlinker/core/firms';
import { NO_SERVICE, readServiceChoices } from '@openlinker/core/identifier-mapping';
import type { SalesDocumentOrderFacts } from '@openlinker/core/sales-documents';

export function withAccountIssuers(
  facts: SalesDocumentOrderFacts,
  scope: FirmScope | undefined
): SalesDocumentOrderFacts {
  const { invoice, receipt } = readServiceChoices(scope?.source?.config);
  if (invoice === undefined && receipt === undefined) return facts;
  const issuer = (choice: string): string | null => (choice === NO_SERVICE ? null : choice);
  return {
    ...facts,
    accountIssuers: {
      ...(invoice === undefined ? {} : { invoice: issuer(invoice) }),
      ...(receipt === undefined ? {} : { receipt: issuer(receipt) }),
    },
  };
}
