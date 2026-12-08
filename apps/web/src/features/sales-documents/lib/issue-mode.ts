/**
 * Issue mode
 *
 * When a connection issues its documents, read from its trigger model: on its own once paid or
 * shipped, by hand with the Issue button, or in a daily batch. The two automatic triggers read the
 * same to the operator on these screens, so they share one mode.
 *
 * @module features/sales-documents/lib
 */
import type { SalesDocumentIssueMode } from '../api/sales-document-channel.types';

export function issueModeOf(triggerModel: string | null | undefined): SalesDocumentIssueMode {
  if (triggerModel === 'batched') return 'batch';
  if (triggerModel === 'auto-on-paid' || triggerModel === 'auto-on-shipped') return 'auto';
  // `manual` and anything this build does not know: never claim a document appears on its own.
  return 'manual';
}
