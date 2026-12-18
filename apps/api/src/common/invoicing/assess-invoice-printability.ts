/**
 * Can this invoice be printed, or at least opened, by a person?
 *
 * One question with one answer for every surface that shows an issued invoice: the bench documents read
 * (what goes in the box) and the order's invoice read (what the card offers). It asks the same two things the
 * rendered-document download route asks - the clearance is `accepted`, and the provider's adapter can render the
 * kind it is asked for - and, failing that, whether the authority gives the document a public link a person can
 * print from. A provider that cannot be resolved at all degrades to "not printable": a disabled connection must
 * not blank the read it is part of.
 *
 * A plain function over an injected `IIntegrationsService`, not a service class: it has no state and no HTTP
 * dependency, and both callers already hold the integrations service.
 *
 * @module apps/api/src/common/invoicing
 */
import {
  isRegulatoryDocumentReader,
  isRegulatoryVerificationLinkReader,
  supportsRegulatoryDocumentKind,
  type InvoiceRecord,
  type InvoicingPort,
} from '@openlinker/core/invoicing';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { LoggerPort } from '@openlinker/shared/logging';

export interface InvoicePrintability {
  readonly printable: boolean;
  /** Neutral URL only; its format is the adapter's. */
  readonly verificationUrl: string | null;
}

export const NOT_PRINTABLE: InvoicePrintability = { printable: false, verificationUrl: null };

export async function assessInvoicePrintability(
  integrations: IIntegrationsService,
  record: InvoiceRecord,
  logger?: Pick<LoggerPort, 'warn'>
): Promise<InvoicePrintability> {
  if (record.regulatoryStatus !== 'accepted') return NOT_PRINTABLE;
  try {
    const adapter = await integrations.getCapabilityAdapter<InvoicingPort>(
      record.connectionId,
      'Invoicing'
    );
    // The SAME question the print route asks, including the kind it asks for (#3648): implementing the reader is
    // not enough, since a provider that only has a confirmation document (KSeF's UPO) would be reported ready and
    // then refused on the press.
    if (isRegulatoryDocumentReader(adapter) && supportsRegulatoryDocumentKind(adapter, 'rendered')) {
      return { printable: true, verificationUrl: null };
    }
    if (isRegulatoryVerificationLinkReader(adapter)) {
      const link = await adapter.getVerificationLink(record);
      return { printable: false, verificationUrl: link?.url ?? null };
    }
    return NOT_PRINTABLE;
  } catch (error) {
    logger?.warn(
      `Could not resolve the invoicing adapter for connection ${record.connectionId}; reporting the ` +
        `invoice as not printable: ${error instanceof Error ? error.message : String(error)}`
    );
    return NOT_PRINTABLE;
  }
}
