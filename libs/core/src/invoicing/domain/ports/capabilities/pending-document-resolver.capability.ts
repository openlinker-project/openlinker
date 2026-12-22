/**
 * Pending Document Resolver Capability (#4624)
 *
 * An optional sub-capability of `InvoicingPort` (ADR-002) for a provider that
 * creates documents asynchronously. When an issuance or correction attempt was
 * left `in-doubt` with a provider task reference, core asks the provider what
 * became of that task instead of sending the document again, which would
 * create a second fiscal document (#4624 live run: an inFakt correction was
 * created after OpenLinker had reported it rejected).
 *
 * The adapter finishes whatever its own success path does after creation (for
 * example a regulatory submission kick) before answering `created`.
 *
 * @module libs/core/src/invoicing/domain/ports/capabilities
 */
import type { InvoicingPort } from '../invoicing.port';
import type { PendingDocumentResolution } from '../../types/pending-document.types';

export interface PendingDocumentResolver {
  /**
   * What became of the provider task. `processing` leaves the record in doubt;
   * a transport failure throws for the caller to retry later.
   */
  resolvePendingDocument(providerTaskRef: string): Promise<PendingDocumentResolution>;
}

export function isPendingDocumentResolver(
  adapter: InvoicingPort,
): adapter is InvoicingPort & PendingDocumentResolver {
  return typeof (adapter as Partial<PendingDocumentResolver>).resolvePendingDocument === 'function';
}
