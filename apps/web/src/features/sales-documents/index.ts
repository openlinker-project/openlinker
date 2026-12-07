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

// #4437 - sales documents per channel: shared pieces, API shapes and hooks for the screens.
export { ConnectionLogo, ConnectionName } from './components/connection-name';
export type { ConnectionLogoProps, ConnectionNameProps } from './components/connection-name';
export { DocumentKindChip } from './components/document-kind-chip';
export type { DocumentKindChipProps, DocumentKindChipSize } from './components/document-kind-chip';
export { SalesDocumentTag } from './components/sales-document-tag';
export type { SalesDocumentTagProps, SalesDocumentTagTone } from './components/sales-document-tag';
export { Seg } from './components/seg';
export type { SegProps } from './components/seg';
export { IssueMode } from './components/issue-mode';
export type { IssueModeProps } from './components/issue-mode';
export { DecisionLine } from './components/decision-line';
export type { DecisionLineProps } from './components/decision-line';
export { Reveal } from './components/reveal';
export type { RevealProps } from './components/reveal';
export { CodeTile } from './components/code-tile';
export type { CodeTileProps } from './components/code-tile';
export { CountryPicker, SUGGESTED_COUNTRY_CODES } from './components/country-picker';
export type { CountryPickerMode, CountryPickerProps } from './components/country-picker';
export { ScopeSwitch } from './components/scope-switch';
export type { ScopeSwitchChannel, ScopeSwitchProps } from './components/scope-switch';
export { SalesDocumentsSubNav, SALES_DOCUMENTS_SUB_NAV_VALUES } from './components/sales-documents-sub-nav';
export type { SalesDocumentsSubNavId, SalesDocumentsSubNavProps } from './components/sales-documents-sub-nav';
export { SalesDocumentsPlaceholder } from './components/sales-documents-placeholder';
export { SalesDocumentsMarketScreen } from './components/sales-documents-market-screen';
export type { SalesDocumentsMarketScreenProps } from './components/sales-documents-market-screen';
export * from './components/sales-document-glyphs';
export { connectionMark } from './lib/connection-mark';
export type { ConnectionMark, SalesDocumentConnectionRef } from './lib/connection-mark';
export { issueModeOf } from './lib/issue-mode';
export { useCountryPhrase } from './lib/use-country-phrase';
export type { CountryPhrase } from './lib/use-country-phrase';
export { SALES_DOCUMENTS_ROUTE_PATHS, salesDocumentsPaths } from './lib/sales-documents-paths';
export * from './api/sales-document-channel.types';
export { useUpdateSalesDocumentRuleMutation } from './hooks/use-update-sales-document-rule-mutation';
export type { UpdateSalesDocumentRuleVariables } from './hooks/use-update-sales-document-rule-mutation';
export { useEnableSalesDocumentRuleMutation } from './hooks/use-enable-sales-document-rule-mutation';
export { useDisableSalesDocumentRuleMutation } from './hooks/use-disable-sales-document-rule-mutation';
export { useSalesDocumentRulePreviewQuery } from './hooks/use-sales-document-rule-preview-query';
export { useSalesDocumentOrderCheckQuery } from './hooks/use-sales-document-order-check-query';
export { SalesDocumentsFrame, useSalesDocumentsToast } from './components/sales-documents-frame';
export type { SalesDocumentsFrameProps, SalesDocumentsToast } from './components/sales-documents-frame';
export { SalesDocumentsCountriesScreen } from './components/sales-documents-countries-screen';
export { SalesDocumentsConnectionsScreen } from './components/sales-documents-connections-screen';
export { SalesDocumentsBatchesScreen } from './components/sales-documents-batches-screen';
export type { SalesDocumentsBatchesScreenProps } from './components/sales-documents-batches-screen';
export { SalesDocumentsGiftsScreen } from './components/sales-documents-gifts-screen';

// #4437 S7 - the order check, the routing trace (order check and order page) and the help guide.
export { SalesDocumentOrderCheck, ORDER_CHECK_FROM } from './components/sales-document-order-check';
export { RoutingTrace } from './components/routing-trace';
export type { RoutingTraceProps } from './components/routing-trace';
export { SALES_DOCUMENTS_GUIDE_ANCHORS, useSalesDocumentsGuide } from './lib/use-sales-documents-guide';
export type { SalesDocumentsGuideAnchor } from './lib/use-sales-documents-guide';
export { OrderRoutingTraceSection } from './components/order-routing-trace-section';
export type { OrderRoutingTraceSectionProps } from './components/order-routing-trace-section';
export { parseOrderCheckSearch, toOrderCheckSearch } from './lib/order-check-search';
export type { OrderCheckFilters } from './lib/order-check-search';
