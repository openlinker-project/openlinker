/**
 * Resolve an in-doubt asynchronous attempt by asking the provider (#4624)
 *
 * Shared by `InvoiceService` (the same correction requested again) and
 * `PendingRecoveryService` (the periodic sweep), so both answer the question
 * the same way. Only a `failed` / `in-doubt` record that carries a provider
 * task reference qualifies; anything else is returned unchanged.
 *
 * - `created`: the provider made the document after OpenLinker stopped
 *   waiting. The record becomes `issued`; its line snapshot was stored with the
 *   failure, so a later correction diffs against it. Nothing is sent again.
 * - `refused`: the provider definitely made nothing, so the record becomes a
 *   re-attemptable `rejected` failure.
 * - `processing`: unchanged, still in doubt.
 *
 * @module libs/core/src/invoicing/application/services
 */
import type { Logger } from '@openlinker/shared/logging';
import type { InvoiceRecord } from '../../domain/entities/invoice-record.entity';
import type { InvoiceRecordRepositoryPort } from '../../domain/ports/invoice-record-repository.port';
import type { InvoicingPort } from '../../domain/ports/invoicing.port';
import { isPendingDocumentResolver } from '../../domain/ports/capabilities/pending-document-resolver.capability';

export function isResolvableInDoubt(record: InvoiceRecord): boolean {
  return record.status === 'failed' && record.failureMode === 'in-doubt' && record.providerTaskRef !== null;
}

export async function resolveInDoubtRecord(
  repo: InvoiceRecordRepositoryPort,
  adapter: InvoicingPort,
  record: InvoiceRecord,
  logger: Logger,
): Promise<InvoiceRecord> {
  if (!isResolvableInDoubt(record) || !isPendingDocumentResolver(adapter) || record.providerTaskRef === null) {
    return record;
  }
  const answer = await adapter.resolvePendingDocument(record.providerTaskRef);
  switch (answer.state) {
    case 'processing':
      return record;
    case 'created':
      logger.warn(
        `In-doubt record ${record.id} resolved: the provider created document ${answer.providerInvoiceId} ` +
          `after OpenLinker stopped waiting; recorded as issued, nothing sent again`,
      );
      return repo.updateOutcome(record.id, {
        status: 'issued',
        providerInvoiceId: answer.providerInvoiceId,
        providerInvoiceNumber: answer.providerInvoiceNumber,
        regulatoryStatus: answer.regulatoryStatus,
        clearanceReference: answer.clearanceReference,
        issuedAt: answer.issuedAt ?? new Date(),
        errorMessage: null,
        failureMode: null,
        failureCode: null,
        failureReason: null,
        leaseExpiresAt: null,
      });
    case 'refused':
      logger.warn(`In-doubt record ${record.id} resolved: the provider created nothing`);
      return repo.updateOutcome(record.id, {
        failureMode: 'rejected',
        failureCode: 'provider-rejected',
        failureReason: answer.reason,
        providerTaskRef: null,
      });
  }
}
