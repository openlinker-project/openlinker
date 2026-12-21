/**
 * Pending document resolution (#4624)
 *
 * Some providers create a document asynchronously: they accept the request,
 * hand back a task reference and finish later. When OpenLinker stops waiting
 * before the task finishes, the attempt is recorded `failed` / `in-doubt` with
 * that reference, and this is what the provider answers when asked about it
 * again. `created` carries only the identity of the document the provider
 * made; the rest of the record (lines, buyer) was captured from the request.
 *
 * @module libs/core/src/invoicing/domain/types
 */
import type { RegulatoryStatus } from './invoicing.types';

export type PendingDocumentResolution =
  | { readonly state: 'processing' }
  | {
      readonly state: 'created';
      readonly providerInvoiceId: string;
      readonly providerInvoiceNumber: string | null;
      readonly regulatoryStatus: RegulatoryStatus;
      readonly clearanceReference: string | null;
      /** The provider's own creation instant, or `null` when it reports none. */
      readonly issuedAt: Date | null;
    }
  | {
      readonly state: 'refused';
      /** Operator-safe sentence: the adapter vouches it carries no buyer data. */
      readonly reason: string;
    };

/**
 * The task reference an adapter attaches to an in-doubt error, read
 * structurally so core never imports an adapter's error class.
 */
export function readProviderTaskRef(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const ref = (error as { providerTaskRef?: unknown }).providerTaskRef;
  return typeof ref === 'string' && ref.length > 0 ? ref : null;
}
