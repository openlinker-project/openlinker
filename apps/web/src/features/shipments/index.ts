/**
 * Shipments — public surface
 *
 * Public barrel for the shipments feature (#770). Cross-feature / cross-plugin
 * consumers import only from here. Kept minimal — the `/shipments` page is the
 * only consumer today, and pages may deep-import feature internals, so nothing
 * external needs these yet. Exports are listed so a future consumer (e.g. an
 * order-detail shipment summary) has a stable seam.
 */
export type {
  Shipment,
  ShipmentFilters,
  ShipmentStatus,
  ShippingMethod,
  PaginatedShipments,
  DispatchResult,
  GenerateLabelInput,
  ShipmentLabelReason,
  NotifyDispatchedResult,
  KnownCarrier,
  BulkDispatchItem,
  BulkGenerateLabelsInput,
  BulkDispatchResult,
  PerOrderDispatchResult,
  ShippingServiceOption,
} from './api/shipments.types';
export {
  KNOWN_CARRIER_VALUES,
  SHIPPING_METHOD_LABEL,
  SHIPPING_METHOD_VALUES,
  SHIPMENT_STATUS_VALUES,
  DELIVERY_INTENT_LABEL,
  BULK_DISPATCH_MAX_ITEMS,
  REDACTED_ERROR_MESSAGE,
} from './api/shipments.types';
export {
  PROCESSOR_FILTER_VALUES,
  PROCESSOR_KIND_VALUES,
  PROCESSOR_KIND_LABEL,
  deriveProcessor,
  parseProcessorFilter,
  toShipmentProcessorFilters,
} from './lib/processor';
export type { ProcessorFilter, ProcessorKind } from './lib/processor';
export { ProcessorBadge } from './components/processor-badge';
// Exported so a page that composes several features can invalidate shipments after
// a cross-feature act (the order cancel voids labels, #3541).
export { shipmentsQueryKeys } from './api/shipments.query-keys';
export { useShipmentsQuery } from './hooks/use-shipments-query';
export { useOrderShipmentsQuery } from './hooks/use-order-shipments-query';
export { useGenerateLabelMutation } from './hooks/use-generate-label-mutation';
export { useCancelShipmentMutation } from './hooks/use-cancel-shipment-mutation';
export { useNotifyDispatchedMutation } from './hooks/use-notify-dispatched-mutation';
export {
  useShippingServicesQuery,
  isShippingServiceCatalogUnsupported,
} from './hooks/use-shipping-services-query';
export { useLabelDownload } from './hooks/use-label-download';
export type { LabelDownloadResult } from './hooks/use-label-download';
// Shared blob-download trigger (#3534) — orders' export dialog downloads a
// generated CSV/XLSX the same way a label is downloaded: an authenticated
// `requestBlob` fetch, then this in-memory object-URL + `<a download>` click.
export { triggerBlobDownload, extensionForBlob } from './lib/label-download';
export { resolveLabelDownloadError } from './lib/label-download-error';
export type { LabelDownloadError } from './lib/label-download-error';
export { useBulkGenerateLabelsMutation } from './hooks/use-bulk-generate-labels-mutation';
export { useProtocolDownload } from './hooks/use-protocol-download';
export { HandoverProtocolAction } from './components/handover-protocol-action';
export { DisplayStatusBadge } from './components/display-status-badge';
export type { DisplayStatusBadgeProps } from './components/display-status-badge';
export { DISPLAY_STATUS_KIND_VALUES } from './api/display-status.types';
export type {
  DisplayParcel,
  DisplayStatus,
  DisplayStatusKind,
  DisplayStatusReason,
} from './api/display-status.types';
export { displayStatusGuide } from './lib/display-status-guide';
export { buildCarrierTrackingUrl, getCarrierDisplayName } from './lib/carrier-tracking-url';
export { resolveShipmentCarrierName } from './lib/shipment-carrier-name';
export type { ShipmentCarrierNameInput } from './lib/shipment-carrier-name';
export { pickActiveShipment } from './lib/pick-active-shipment';
export {
  extractShippingFieldErrors,
  shippingFieldErrorsToList,
} from './lib/extract-shipping-field-errors';
export { extractShippingTraceId } from './lib/extract-shipping-trace-id';
export {
  CAN_GENERATE,
  CAN_CANCEL,
  CAN_NOTIFY_DISPATCHED,
  CAN_DOWNLOAD_LABEL,
  isPreWaybill,
  canRegenerateLabel,
} from './lib/shipment-action-eligibility';
export { cancelShipmentCopy } from './lib/cancel-shipment-dialog';
export type { CancelShipmentCopy } from './lib/cancel-shipment-dialog';
export {
  classifyCancelShipmentError,
  canRetryCancelShipment,
  CancelShipmentErrorKindValues,
} from './lib/cancel-shipment-error';
export type { CancelShipmentErrorKind } from './lib/cancel-shipment-error';
export { CancelShipmentErrorAlert } from './components/cancel-shipment-error-alert';
export { ShipmentSeverityLabel } from './components/shipment-severity-label';
export {
  LOCKER_TEMPLATE_DIMENSIONS_CM,
  LOCKER_TEMPLATE_GABARYT,
  LOCKER_TEMPLATE_VALUES as SHIPMENT_LOCKER_TEMPLATE_VALUES,
  isLockerTemplate,
} from './lib/parcel-templates';
export type { LockerTemplate as ShipmentLockerTemplate } from './lib/parcel-templates';
export { LabelCard } from './components/label-card';
export type { LabelCardFailure, LabelCardProps } from './components/label-card';
export { resolveLabelCardState } from './lib/label-card-state';
export {
  LabelCardStageValues,
  LabelCardStatusValues,
  LabelCardRouteCaseValues,
  LabelCardActionIdValues,
  LabelRailStepValues,
} from './lib/label-card-state.types';
export type {
  CardTone,
  LabelCardAction,
  LabelCardActionId,
  LabelCardCallout,
  LabelCardFacts,
  LabelCardInput,
  LabelCardParcel,
  LabelCardRail,
  LabelCardRouteCase,
  LabelCardStage,
  LabelCardState,
  LabelCardStatus,
  LabelCardVoidOutcome,
  LabelRailStep,
} from './lib/label-card-state.types';
export { LabelPreview, type LabelPreviewProps } from './components/label-preview';
