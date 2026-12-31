/**
 * Orders — public surface
 *
 * Public barrel for the orders feature. Cross-feature / cross-plugin consumers
 * import only from here. Kept narrow — pages may still deep-import feature
 * internals (per `docs/frontend-architecture.md § Feature Public Surface`'s
 * "Out of scope today" note), so this is the seam other features and plugins
 * bind against.
 *
 * Cross-feature consumers today: `use-notify-dispatched-mutation` (#769),
 * which needs `ordersQueryKeys.all` to invalidate the orders domain on
 * dispatch-notify success; and the `shipments` feature's `/shipments` page
 * (#1826), which needs `ConnectionDot` for its Provider column. The
 * per-status shipment-action-eligibility `Set`s live on the `shipments`
 * barrel instead (they're keyed on `ShipmentStatus`, which `shipments` owns)
 * — both this feature's `ShipmentActionButtons` and the `/shipments`
 * accordion import them from there, so neither barrel depends on the other
 * for that policy.
 *
 * `OrderIdentityCell` (#2087) is exported for the same reason `ConnectionDot`
 * is: the Shipments and Invoices lists render an order's identity and orders is
 * the feature that owns what an order identity looks like (#1996).
 */
export { ordersQueryKeys } from './api/orders.query-keys';
// Exported for the #2366 automation dry-run order picker, which needs a
// "last 30 days" list. The hook and its filter type are the whole surface it
// consumes; `features/automation` imports them from this barrel like any other
// cross-feature consumer.
export { useOrdersQuery, useOrderRowsQuery } from './hooks/use-orders-query';
export { useOrderPipelineSummaryQuery } from './hooks/use-order-pipeline-summary-query';
// #3293 — the fulfilment work detail page's "Payment" panel resolves the
// task's own order (`task.orderId`) through this SAME hook rather than a
// second one, so there is exactly one read of "one order by id" in the app.
export { useOrderQuery } from './hooks/use-order-query';
export { useOrderRefundsQuery } from './hooks/use-order-refunds-query';
export { ShippingNoticeList } from './components/shipping-notice-list';
export { buildShippingNoticeRows } from './lib/shipping-notice-rows';
export type { ShippingNoticeRow } from './lib/shipping-notice-rows';
export { ShippingNoticeStateValues } from './api/orders.types';
// #2254 — the invoice panel needs the parsed lines to decide WHICH remedy a
// missing rate calls for; the reason alone cannot say.
export { parseOrderSnapshot, PaymentMethodValues } from './api/order-snapshot.schema';
// #2534 - the runtime arrays back the reason-to-copy map's own coverage test in
// `features/sales-documents`; the types alone cannot be enumerated at runtime.
export {
  SalesDocumentGateBlockReasonValues,
  SalesDocumentUnresolvedReasonValues,
} from './api/orders.types';
export type {
  ParsedOrderItem,
  ParsedOrderTotals,
  PaymentMethod,
} from './api/order-snapshot.schema';
// #4463 - read by the fulfilment feature's tasks panel ("send to packing").
export type { SendOrderToPackingResult } from './api/order-bulk-actions.types';
export type {
  OrderRecord,
  // #3557 - the retry-routing result, read by the fulfilment feature's routing panel.
  RetryOrderRoutingResult,
  OrderFilters,
  OrderPagination,
  PaginatedOrders,
  // #2534 - the reason vocabularies mirrored from `@openlinker/core/sales-documents`
  // live here because the order payload carries them. `features/sales-documents`
  // owns the operator-facing copy for each value and type-imports these to key it.
  SalesDocumentGateBlockReasonValue,
  SalesDocumentUnresolvedReasonValue,
} from './api/orders.types';
// #2441 review S9 — `OrderRecord.lifecyclePhase` is part of the shape the
// `invoicing` and `shipments` features type-import from this barrel, so the
// union naming its values belongs here too. Structural typing kept them
// compiling without it, but no cross-feature consumer could NAME the type.
// From the types-only module, never the label/tone lib (see S10).
export type { OrderLifecyclePhaseValue } from './lib/order-lifecycle-phase.types';
// #2350 — the SINGLE source for the shortfall sentence. AC1 requires the row
// badge and `W2-19`'s attention-table title to be byte-identical, so #2356
// imports these builders rather than restating the string; a second copy cannot
// exist without deleting this import. The copy lives in `orders.stockAtRisk`;
// a surface outside the feature binds it with `useStockAtRiskText()`.
export {
  stockAtRiskTitle,
  stockAtRiskBadge,
  stockAtRiskCallout,
  shortfallItemLabel,
} from './lib/stock-at-risk';
export type { StockAtRiskText } from './lib/stock-at-risk.types';
export { useStockAtRiskText } from './hooks/use-stock-at-risk-text';
export { StockAtRiskBadge } from './components/stock-at-risk-badge';
export { StockAtRiskCallout } from './components/stock-at-risk-callout';
export type { OrderReservationShortfall } from './api/orders.types';
// #3307 — the merged /sales-documents list renders the SAME per-record shape
// the order-detail panel and the /orders row already do (ADR-065), so the new
// list feature imports it here rather than hand-mirroring a second copy of a
// multi-field discriminated union.
export type {
  SalesDocumentIdentity,
  SalesDocumentInvoiceView,
  SalesDocumentReceiptView,
  SalesDocumentRecordView,
} from './api/orders.types';
export { ConnectionDot } from './components/connection-dot';
// #3188: the invoices LIST renders the same three buyer-tax-id states the
// order detail does, by rendering the same component rather than a second
// copy of the vocabulary. Consumed from `pages/`, which sits above both
// features, so no feature-to-feature edge is created.
export { OrderBuyerTaxIdValue } from './components/order-buyer-tax-id-value';
export { OrderIdentityCell, formatOrderRef } from './components/order-identity-cell';
export type { OrderIdentityCellProps } from './components/order-identity-cell';
export { OrderItemsMenuCell } from './components/order-items-menu-cell';
export { OrderSummaryMenuCell } from './components/order-summary-menu-cell';
export type { OrderItemsMenuCellProps } from './components/order-items-menu-cell';
export { OrderAmount, OrderPlacedTime } from './components/order-money-cells';
export { OrderNumber, formatOrderNumber } from './components/order-number';
export type { OrderNumberProps } from './components/order-number';

// #3096 — the fulfilment task detail is built from the order page's own
// modules rather than new variations of them: the product identity a line
// renders, and the shipment, sales-document and totals panels its right-hand
// column stacks. One component per idea, so the two pages cannot drift.
export { OrderLineItemIdentity } from './components/order-line-item-identity';
export type { OrderLineItemIdentityProps } from './components/order-line-item-identity';
export { OrderShipmentPanel } from './components/order-shipment-panel';
export { SalesDocumentPanel } from './components/sales-document-panel';
export { OrderTotalsPanel } from './components/order-totals-panel';

// #2382 — the refund confirmation form and its vocabulary live in `orders`
// because `refund_records` and `IOrderRefundService` do; the returns money panel
// is the first consumer and the order-level capture path is the second. The
// barrel is the only route: eslint hard-blocks deep imports of `features/orders/**`.
// They could not live in `shared/` — that layer must not import features and must
// stay domain-agnostic (frontend-architecture.md § Dependency Rules).
export { RefundConfirmationForm } from './components/refund-confirmation-form';
export type { RefundConfirmationSubmission } from './components/refund-confirmation-form';
export {
  refundSendTargetOf,
  useRefundSendTarget,
  type RefundSendTarget,
} from './lib/refund-send-target';
export { useOrderDocumentEmailsQuery } from './hooks/use-order-document-emails-query';
export { REFUND_REASON_VALUES, describeRefundReason, isRefundReason } from './lib/refund-reason';
export type { RefundReason } from './lib/refund-reason';

// #2383 — the returns feature maps its own acts into the orders timeline's row
// shape. Exported as a TYPE only: the timeline component itself stays a deep
// import for the one page that mounts it, and no sibling gains the ability to
// render an orders timeline of its own.
export type { TimelineEvent, DatedTimelineEvent } from './components/order-activity-timeline';

// #2646 — the presentational timeline list, extracted when the return detail
// became a second consumer. A VALUE export, unlike the row type above: the
// returns feature renders it. The order timeline itself stays private; only the
// row rendering is shared, so no sibling can render an order's history.
export { ActivityTimelineList } from './components/activity-timeline-list';

// #2411 — the work-grain fulfilment-task panel renders the SAME `HoldReason`
// vocabulary at a different grain. It imports these rather than mirroring them:
// a second frontend copy of one union would need a second guard script, and
// `scripts/check-hold-reason-mirror.mjs` already pins this one against core.
export { paymentMethodLabel } from './lib/payment-method';
export { HoldReasonValues, holdReasonLabel } from './lib/order-hold.types';
// The Settings tag manager (`pages/settings`) reads the tag copy and limits
// through these rather than the `orders` namespace itself.
export { useOrderTagsCopy } from './hooks/use-order-tags-copy';
export { ORDER_TAG_LIMIT, ORDER_TAG_NAME_MAX_LENGTH, orderTagColorLabel } from './lib/order-tags';
export type { OrderTagsCopy } from './lib/order-tags.types';

export { OrderConnectionChip } from './components/order-connection-chip';
