/**
 * Resolve an in-doubt asynchronous attempt by asking the provider (#4624)
 *
 * Shared by `InvoiceService` (the same correction requested again) and
 * `PendingRecoveryService` (the periodic sweep), so both answer the question
 * the same way. Only a `failed` / `in-doubt` record that carries a provider
 * task reference qualifies; anything else is returned unchanged.
 *
 * - `created`: the provider made the document after OpenLinker stopped
 *   waiting. The record becomes `issued` with the same fields the synchronous
 *   success path writes: the document content built from the line snapshot
 *   stored with the failure, the provider's printed dates, seller and source
 *   document when it reports them. Nothing is sent again.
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
import { computeStoredDocumentHash } from '../../domain/types/stored-document-hash.types';
import { buildIssuedDocumentContent } from './issued-document-content';

export function isResolvableInDoubt(record: InvoiceRecord): boolean {
  return (
    record.status === 'failed' &&
    record.failureMode === 'in-doubt' &&
    record.providerTaskRef !== null
  );
}

export async function resolveInDoubtRecord(
  repo: InvoiceRecordRepositoryPort,
  adapter: InvoicingPort,
  record: InvoiceRecord,
  logger: Logger
): Promise<InvoiceRecord> {
  if (
    !isResolvableInDoubt(record) ||
    !isPendingDocumentResolver(adapter) ||
    record.providerTaskRef === null
  ) {
    return record;
  }
  const answer = await adapter.resolvePendingDocument(record.providerTaskRef);
  switch (answer.state) {
    case 'processing':
      return record;
    case 'created': {
      const issuedAt = answer.issuedAt ?? new Date();
      // The requested lines were stored with the failure; the issued record
      // keeps them with the dates the provider actually printed.
      const requested = record.issuedLineSnapshot;
      const saleDate = answer.documentDates?.saleDate ?? requested?.saleDate;
      const issuedLineSnapshot = requested
        ? {
            ...requested,
            ...(answer.documentDates?.issueDate !== undefined
              ? { issueDate: answer.documentDates.issueDate }
              : {}),
            ...(saleDate ? { saleDate } : {}),
          }
        : null;
      logger.warn(
        `In-doubt record ${record.id} resolved: the provider created document ${answer.providerInvoiceId} ` +
          `after OpenLinker stopped waiting; recorded as issued, nothing sent again`
      );
      return repo.updateOutcome(record.id, {
        status: 'issued',
        providerInvoiceId: answer.providerInvoiceId,
        providerInvoiceNumber: answer.providerInvoiceNumber,
        regulatoryStatus: answer.regulatoryStatus,
        clearanceReference: answer.clearanceReference,
        issuedAt,
        errorMessage: null,
        failureMode: null,
        failureCode: null,
        failureReason: null,
        leaseExpiresAt: null,
        issuedLineSnapshot,
        documentContent: requested
          ? buildIssuedDocumentContent(
              requested,
              issuedAt,
              answer.seller ?? null,
              answer.documentLines,
              {
                saleDate: saleDate ?? null,
              }
            )
          : null,
        sourceDocument: answer.sourceDocument ?? null,
        sourceDocumentHash: answer.sourceDocument
          ? computeStoredDocumentHash(answer.sourceDocument)
          : null,
      });
    }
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
