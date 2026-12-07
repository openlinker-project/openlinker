/**
 * Sales Documents — public surface (#2159)
 *
 * Public barrel for the sales-documents feature. Anything other features,
 * pages, or plugins consume must be re-exported here; deep imports into
 * `features/sales-documents/api|hooks|lib|components` are banned by ESLint
 * for cross-feature consumers (#609).
 */
export { useDocumentCardCopy, useRegulatoryAuthorityName } from './lib/use-document-card-copy';
export { SalesDocumentsPanel } from './components/sales-documents-panel';
export { SalesDocumentsTile } from './components/sales-documents-tile';
export { SalesDocumentRuleEnginePanel } from './components/sales-document-rule-engine-panel';

export type {
  SalesDocumentCapability,
  SalesDocumentKind,
  ConcreteDocumentKind,
  SalesDocumentRow,
  SalesDocumentConfigPatch,
} from './api/sales-documents.types';
export { SALES_DOCUMENT_KIND_VALUES, getSalesDocumentIssuesOptions } from './api/sales-documents.types';

export { deriveSalesDocumentRows, issuedDocumentKinds } from './lib/derive-sales-document-rows';
export { detectSalesDocumentConflict } from './lib/detect-sales-document-conflict';
export type { SalesDocumentConflictKind } from './lib/detect-sales-document-conflict';

// #2534 - the one reason-to-copy map every sales-document surface reads. Its
// keys are guarded against the backend unions by
// `scripts/check-sales-document-reason-mirror.mjs`.
export {
  SALES_DOCUMENT_GATE_REASON_COPY,
  SALES_DOCUMENT_UNRESOLVED_REASON_COPY,
  resolveSalesDocumentReasonCopy,
} from './lib/sales-document-reasons';
export type {
  SalesDocumentReasonCopy,
  SalesDocumentGateReasonCopy,
  SalesDocumentReasonTone,
} from './lib/sales-document-reasons';

// #3340 follow-up — whether a missing document is on a list anyone will see.
// Derived from the same guarded values array as the copy map above.
export { resolveInvoiceAbsenceAudience } from './lib/invoice-absence-audience';
export type { InvoiceAbsenceAudience } from './lib/invoice-absence-audience';

// #3307 — one word/tone rule for an EXISTING record, shared between the
// /orders row (via features/orders/lib/sales-document-cell-state.ts) and the
// merged /sales-documents list.
export { resolveSalesDocumentRecordWord } from './lib/resolve-sales-document-record-word';
export type {
  SalesDocumentRecordTone,
  SalesDocumentRecordWord,
} from './lib/resolve-sales-document-record-word';

// #3307 — the merged, keyset-paginated /sales-documents list (#3306).
export { useSalesDocumentsListQuery } from './hooks/use-sales-documents-list-query';
export { SalesDocumentListCell } from './components/sales-document-list-cell';
export type {
  PaginatedSalesDocuments,
  SalesDocumentListAmount,
  SalesDocumentListFilters,
  SalesDocumentListItem,
  SalesDocumentListPagination,
} from './api/sales-document-list.types';

// #3584 — batch issuing screen (mockup M15) and the one spelling of its URL.
export { SalesDocumentBatchScreen } from './components/sales-document-batch-screen';
export { BATCH_SCREEN_ROUTE_PATH, batchScreenPath } from './lib/batch-screen-path';

// #4321 - the one resolver every sales document card reads (bench and order detail).
export { resolveSalesDocumentCardState } from './lib/sales-document-card-state';
export {
  KsefRailStepValues,
  SalesDocumentCardActionIdValues,
  SalesDocumentCardStageValues,
} from './lib/sales-document-card-state.types';
export type {
  DocumentCardTone,
  KsefRailStep,
  ReceiptHandoverState,
  ReceiptLinkReading,
  SalesDocumentCardAction,
  SalesDocumentCardActionId,
  SalesDocumentCardCallout,
  SalesDocumentCardFacts,
  SalesDocumentCardInput,
  SalesDocumentCardKind,
  SalesDocumentCardRail,
  SalesDocumentCardStage,
  SalesDocumentCardState,
  SalesDocumentCardStatus,
  SalesDocumentRegulatoryStatus,
} from './lib/sales-document-card-state.types';
export { isKsefPlatform, toRegulatoryStatus } from './lib/regulatory-status';
export { SalesDocumentCard } from './components/sales-document-card';
export type { SalesDocumentCardProps } from './components/sales-document-card';
