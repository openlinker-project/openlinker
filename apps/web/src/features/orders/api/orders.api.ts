/**
 * Orders API Client
 *
 * Thin API module for the orders feature. Provides typed methods for
 * listing orders and fetching individual order details.
 *
 * @module apps/web/src/features/orders/api
 */
import type { PaginatedTotal, RowsPage } from '../../../shared/api/paginated-total.types';
import { orderMembershipFilters } from './orders.query-keys';
import { parseOrderNoteTimeline } from './order-note-timeline.schema';
import type {
  OrderFilters,
  OrderPagination,
  PaginatedOrders,
  OrderRecord,
  SourceChangeResult,
  RetryOrderDestinationResult,
  RetryOrderRoutingResult,
  UnmatchedLinesResult,
  UnmatchedLinesWriteResult,
  PaymentWritebackRetryResult,
  PaymentWritebackHandledResult,
  RetryShippingNoticeTrackingResult,
  OrderHealthSummary,
  OrderHealthSummaryFilters,
  OrderSlaSummary,
  OrderLifecyclePhaseSummary,
  OrderPipelineSummary,
  OrderPipelineSummaryFilters,
  PlaceOrderHoldRequest,
  PlaceOrderHoldResult,
  ReleaseOrderHoldRequest,
  ReleaseOrderHoldResult,
  OrderLineCostsResult,
  OrderNote,
  CreateOrderNoteRequest,
  UpdateOrderNoteRequest,
  OrderNoteTimelineEntry,
  OrderDocumentEmailEntry,
  OrderTag,
  OrderTagColorValue,
  BulkAssignOrderTagResult,
  OrderColumnPreset,
  OrderExportRun,
  CreateOrderExportRequest,
} from './orders.types';
import type {
  CancelOrderRequest,
  CancelOrderResult,
  ConfirmOrderChangeResult,
  OrderChangeView,
} from './order-cancel.types';
import {
  SEND_TO_PACKING_BULK_MAX,
  type BulkBuyerNoteReadResult,
  type BulkCancelOrdersRequest,
  type BulkCancelOrdersResult,
  type BulkRemoveOrderTagResult,
  type BulkSendOrdersToPackingResult,
  type SendOrderToPackingResult,
} from './order-bulk-actions.types';
import type { OrderRefundRecord, RecordOrderRefundRequest } from './order-refund.types';
import type {
  ConfirmOrderChangeRequest,
  EditOrderAddressRequest,
  EditOrderDeliveryMethodRequest,
  EditOrderDiscountRequest,
  EditOrderLinesRequest,
  OrderDiscountResult,
  OrderEditResult,
  OrderEditsView,
} from './order-edit.types';

export interface OrdersApi {
  list: (filters?: OrderFilters, pagination?: OrderPagination) => Promise<PaginatedOrders>;
  /**
   * The page WITHOUT its total (#2947). Pair with {@link OrdersApi.count}.
   *
   * This is the read #2843 measured: at a million rows the count was 142 ms of
   * a 149 ms request, because `syncStatus @> ...` is a jsonb containment no
   * plain index serves and a count cannot stop after twenty matches.
   */
  listRows: (
    filters?: OrderFilters,
    pagination?: OrderPagination,
  ) => Promise<RowsPage<OrderRecord>>;
  /** The total WITHOUT its page (#2947). Takes the filters alone. */
  count: (filters?: OrderFilters, init?: RequestInit) => Promise<PaginatedTotal>;
  statusSummary: (filters?: OrderHealthSummaryFilters) => Promise<OrderHealthSummary>;
  slaSummary: (filters?: OrderHealthSummaryFilters) => Promise<OrderSlaSummary>;
  /** Per-lifecycle-phase counts (#2310) — the chip-row counts on the orders list. */
  lifecycleSummary: (filters?: OrderHealthSummaryFilters) => Promise<OrderLifecyclePhaseSummary>;
  /** The Start page's order pipeline for a window (#4552). */
  pipelineSummary: (filters?: OrderPipelineSummaryFilters) => Promise<OrderPipelineSummary>;
  getById: (internalOrderId: string) => Promise<OrderRecord>;
  retryDestination: (
    internalOrderId: string,
    destinationConnectionId: string,
  ) => Promise<RetryOrderDestinationResult>;
  /**
   * Route a held order again (#3558). Answers 202 with the enqueued job; the
   * outcome shows on the order itself. 409 carries a `code` naming why not.
   */
  retryRouting: (internalOrderId: string) => Promise<RetryOrderRoutingResult>;
  /**
   * Route an order that never reached the pack bench, through the same path
   * ingestion uses (#4463). Every outcome is a 200 body naming what happened.
   */
  sendToPacking: (
    internalOrderId: string,
    options?: { takeOverFromShop?: boolean },
  ) => Promise<SendOrderToPackingResult>;
  /** The same, for many orders; per-row outcomes, never all-or-nothing (#4463). */
  bulkSendToPacking: (
    orderIds: string[],
    options?: { takeOverFromShop?: boolean },
  ) => Promise<BulkSendOrdersToPackingResult>;
  /** Lines with no catalogue product, and the lines processed without one (#4461). */
  getUnmatchedLines: (internalOrderId: string) => Promise<UnmatchedLinesResult>;
  /** Match an unmatched line's offer to a catalogue product (#4461). */
  matchUnmatchedOffer: (
    internalOrderId: string,
    input: { lineId: string; variantId: string },
  ) => Promise<UnmatchedLinesWriteResult>;
  /** Process unmatched lines without a catalogue product (#4461). */
  acceptUnmatchedLines: (
    internalOrderId: string,
    lines: { lineId: string; taxRate: string | null }[],
  ) => Promise<UnmatchedLinesWriteResult>;
  /** Undo processing without a product, while no sales document exists (#4461). */
  undoUnmatchedAcceptance: (internalOrderId: string) => Promise<UnmatchedLinesWriteResult>;
  /** Send the order's tracking number again to the channels that did not take it (#4464). */
  retryShippingNoticeTracking: (internalOrderId: string) => Promise<RetryShippingNoticeTrackingResult>;
  /** Queue the payment writes again for these orders (#3963). */
  retryPaymentWriteback: (internalOrderIds: string[]) => Promise<PaymentWritebackRetryResult>;
  /** The operator updated the payment in the shop by hand (#3963). */
  markPaymentWritebackHandled: (internalOrderIds: string[]) => Promise<PaymentWritebackHandledResult>;
  /**
   * Mark the order packed (#2287). Returns the updated record, and returns 200
   * on an idempotent replay too — marking an already-packed order keeps the
   * FIRST actor and instant rather than restamping them.
   */
  markPacked: (internalOrderId: string) => Promise<OrderRecord>;
  /** Clear the packed mark (#2287). Clearing an unpacked order is a no-op 200. */
  unmarkPacked: (internalOrderId: string) => Promise<OrderRecord>;
  /**
   * Compare an order the source changed after packing started with its packing
   * work again (#3961). Applies the change when nothing in the box blocks it.
   */
  recheckSourceChange: (internalOrderId: string) => Promise<SourceChangeResult>;
  /** Keep the packing work as it is although the source changed it (#3961). */
  acceptSourceChange: (internalOrderId: string) => Promise<SourceChangeResult>;
  /**
   * Mark the order's buyer note read (#3539). Fill-once and idempotent: a
   * repeat returns the EXISTING marker, so the first reader is never
   * overwritten. A display fact - it gates nothing.
   */
  markBuyerNoteRead: (internalOrderId: string) => Promise<OrderRecord>;
  /**
   * Place a hold (#2341). Admin-only server-side; a second hold on an order
   * that already has one answers 409 `ORDER_ALREADY_ON_HOLD`.
   */
  placeHold: (
    internalOrderId: string,
    body: PlaceOrderHoldRequest,
  ) => Promise<PlaceOrderHoldResult>;
  /**
   * Cancel an order at the operator's request (#3540/#3541). HTTP 200 resolves
   * `cancelled`, HTTP 202 resolves `pending`; a refusal is an `ApiError` whose
   * body `error` carries the machine code.
   */
  cancelOrder: (internalOrderId: string, body: CancelOrderRequest) => Promise<CancelOrderResult>;
  /**
   * Confirm a change the operator reviewed: the credit proposal a cancelled,
   * invoiced order left, a discount's document correction, or (with the optional
   * body) a discount's refund intent. A refund past the ceiling answers 409
   * `refund_ceiling_exceeded` unless the body acknowledges it.
   */
  confirmOrderChange: (
    internalOrderId: string,
    changeId: string,
    body?: ConfirmOrderChangeRequest,
  ) => Promise<ConfirmOrderChangeResult>;
  /**
   * Post-import edits (#3542/#3543, D9). Admin-only, saved in OpenLinker only,
   * and confirmed immediately. `dryRun: true` answers the would-be figures and
   * every refusal without writing. A refusal is an `ApiError` whose body `error`
   * carries the machine code.
   */
  editOrderAddress: (internalOrderId: string, body: EditOrderAddressRequest) => Promise<OrderEditResult>;
  editOrderLines: (internalOrderId: string, body: EditOrderLinesRequest) => Promise<OrderEditResult>;
  editOrderDeliveryMethod: (
    internalOrderId: string,
    body: EditOrderDeliveryMethodRequest,
  ) => Promise<OrderEditResult>;
  editOrderDiscount: (
    internalOrderId: string,
    body: EditOrderDiscountRequest,
  ) => Promise<OrderDiscountResult>;
  /** The order beside the channel's own record of it; `null` for an order nobody edited. */
  getOrderEdits: (internalOrderId: string) => Promise<OrderEditsView | null>;
  /** The order's operator changes, newest first: cancel requests and their credit proposals. */
  listOrderChanges: (internalOrderId: string) => Promise<OrderChangeView[]>;
  /** Record that the operator refunded the buyer. 409 `refund_ceiling_exceeded` carries the figures. */
  recordRefund: (
    internalOrderId: string,
    body: RecordOrderRefundRequest,
  ) => Promise<OrderRefundRecord>;
  listRefunds: (internalOrderId: string) => Promise<OrderRefundRecord[]>;
  /**
   * Release a hold (#2341). Admin-only. Answers 409 `HOLD_ALREADY_RELEASED` on
   * a replay and 400 when a note is required and missing; the success body
   * reports what happened to the provisioning run the hold was suppressing.
   */
  releaseHold: (
    internalOrderId: string,
    holdId: string,
    body: ReleaseOrderHoldRequest,
  ) => Promise<ReleaseOrderHoldResult>;
  /** Cost at order time and margin per line (#3588); admin/operator/viewer only. */
  listLineCosts: (internalOrderId: string) => Promise<OrderLineCostsResult>;
  /** An order's notes, oldest first (#3531). */
  listNotes: (internalOrderId: string) => Promise<OrderNote[]>;
  /** Every attempt to email a document of this order to the buyer (#3551). */
  listDocumentEmails: (internalOrderId: string) => Promise<OrderDocumentEmailEntry[]>;
  /** The notes' authored acts for the Activity timeline (#3531), parsed. */
  listNoteTimeline: (internalOrderId: string) => Promise<OrderNoteTimelineEntry[]>;
  createNote: (internalOrderId: string, body: CreateOrderNoteRequest) => Promise<OrderNote>;
  /** D33: the author edits their own note only; the server answers 403 otherwise. */
  updateNote: (
    internalOrderId: string,
    noteId: string,
    body: UpdateOrderNoteRequest,
  ) => Promise<OrderNote>;
  /** D33: the author or an admin. */
  deleteNote: (internalOrderId: string, noteId: string) => Promise<void>;
  /** Pin a note (author or admin). Unpins the order's previous pin, if any. */
  pinNote: (internalOrderId: string, noteId: string) => Promise<OrderNote>;
  /** Unpin a note (author or admin). */
  unpinNote: (internalOrderId: string, noteId: string) => Promise<OrderNote>;
  /** The workspace tag vocabulary, each with its live order count (#3532). */
  listTags: () => Promise<OrderTag[]>;
  /** D34: admin or operator, from the picker. Refused past the workspace limit of 50. */
  createTag: (name: string, color: OrderTagColorValue) => Promise<OrderTag>;
  /** Admin only — the Settings tag manager. */
  updateTag: (tagId: string, patch: { name?: string; color?: OrderTagColorValue }) => Promise<OrderTag>;
  /** Admin only — also removes every order assignment naming the tag. */
  deleteTag: (tagId: string) => Promise<void>;
  assignTag: (internalOrderId: string, tagId: string) => Promise<void>;
  unassignTag: (internalOrderId: string, tagId: string) => Promise<void>;
  /** Tag ids assigned to one order (#3532). */
  listOrderTags: (internalOrderId: string) => Promise<string[]>;
  /** Assign one tag to every named order — the bulk action bar (#3532). */
  bulkAssignTag: (tagId: string, orderIds: string[]) => Promise<BulkAssignOrderTagResult>;
  /** Remove one tag from every named order (#3545). */
  bulkRemoveTag: (tagId: string, orderIds: string[]) => Promise<BulkRemoveOrderTagResult>;
  /** Cancel many orders with one reason; per-row outcomes, never all-or-nothing (#3545, admin). */
  bulkCancelOrders: (body: BulkCancelOrdersRequest) => Promise<BulkCancelOrdersResult>;
  /** Mark the buyer note read on many orders (#3545, admin and operator). */
  bulkMarkBuyerNoteRead: (orderIds: string[]) => Promise<BulkBuyerNoteReadResult>;

  /** The caller's own saved column presets (#3530, D32). */
  listColumnPresets: () => Promise<OrderColumnPreset[]>;
  /** The workspace default, or `null` if an admin never set one. */
  getWorkspaceDefaultColumnPreset: () => Promise<OrderColumnPreset | null>;
  createColumnPreset: (name: string, columns: string[]) => Promise<OrderColumnPreset>;
  updateColumnPreset: (id: string, patch: { name?: string; columns?: string[] }) => Promise<OrderColumnPreset>;
  deleteColumnPreset: (id: string) => Promise<void>;
  /** Admin only. */
  setWorkspaceDefaultColumnPreset: (columns: string[]) => Promise<OrderColumnPreset>;

  /** Open an export run over the current filtered view or an explicit selection (#3534, D35). */
  requestExport: (body: CreateOrderExportRequest) => Promise<OrderExportRun>;
  getExportRun: (runId: string) => Promise<OrderExportRun>;
  /**
   * The generated file, as a Blob — the API requires a Bearer token, so a
   * plain `<a href>` cannot carry it (the `invoicing`/`shipments` download
   * precedent, `requestBlob` + `triggerBlobDownload`).
   */
  downloadExport: (runId: string) => Promise<Blob>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

interface ApiBlobRequest {
  (path: string, init?: RequestInit): Promise<Blob>;
}

function buildQuery(
  filters?: OrderFilters,
  pagination?: OrderPagination,
  options?: { withTotal?: false },
): string {
  const params = new URLSearchParams();
  if (filters?.salesSpaceId) params.set('salesSpaceId', filters.salesSpaceId);
  if (filters?.sourceConnectionId) params.set('sourceConnectionId', filters.sourceConnectionId);
  if (filters?.syncStatus) params.set('syncStatus', filters.syncStatus);
  if (filters?.customerId) params.set('customerId', filters.customerId);
  if (filters?.createdFrom) params.set('createdFrom', filters.createdFrom);
  if (filters?.createdTo) params.set('createdTo', filters.createdTo);
  if (filters?.recordStatus) params.set('recordStatus', filters.recordStatus);
  if (filters?.health) params.set('health', filters.health);
  if (filters?.orderStatus) params.set('orderStatus', filters.orderStatus);
  if (filters?.sort) params.set('sort', filters.sort);
  if (filters?.dir) params.set('dir', filters.dir);
  if (filters?.dueBefore) params.set('dueBefore', filters.dueBefore);
  if (filters?.slaState) params.set('slaState', filters.slaState);
  if (filters?.fulfillmentState) params.set('fulfillmentState', filters.fulfillmentState);
  // #2310 — the derived lifecycle phase, an axis orthogonal to `health`; both
  // can be applied at once and the server ANDs them.
  if (filters?.phase) params.set('phase', filters.phase);
  // #2342 — the reason axis `?phase=held` cannot express. Reason-scoped only,
  // so there is no boolean form to translate here.
  if (filters?.holdReason) params.set('hold', filters.holdReason);
  // #2100 — a boolean, so it needs the `!== undefined` guard the truthy checks
  // above don't: `false` ("exclude blocked orders") is a real predicate.
  if (filters?.salesDocumentBlocked !== undefined) {
    params.set('salesDocumentBlocked', String(filters.salesDocumentBlocked));
  }
  // #2703/#2704 — boolean, same `!== undefined` guard: `false` ("exclude orders
  // whose routing narrowed the fan-out") is a real predicate, not an absence.
  if (filters?.destinationRoutingBlocked !== undefined) {
    params.set('destinationRoutingBlocked', String(filters.destinationRoutingBlocked));
  }
  // #3482 - booleans, the same `!== undefined` guard: `false` is a real predicate.
  if (filters?.waitingInOpenLinker !== undefined) {
    params.set('waitingInOpenLinker', String(filters.waitingInOpenLinker));
  }
  if (filters?.onPackBench !== undefined) {
    params.set('onPackBench', String(filters.onPackBench));
  }
  // #2306 — boolean, same `!== undefined` guard as above: `false` ("exclude
  // cancelled orders") is a real predicate the dispatch-risk page depends on.
  if (filters?.cancelled !== undefined) {
    params.set('cancelled', String(filters.cancelled));
  }
  // #2353 - boolean, so it needs the `!== undefined` guard for the same reason
  // its two neighbours do: `false` ("exclude orders with an inert state") is a
  // real predicate the backend honours, and a truthy check would silently drop
  // it. The param is the operator-facing `attention`; the repository filter
  // names the full `omsAttention` axis.
  if (filters?.attention !== undefined) {
    params.set('attention', String(filters.attention));
  }
  // #3961 - one named attention reason ("Changed by the shop").
  if (filters?.attentionReason) params.set('attentionReason', filters.attentionReason);
  // #3963 - same `!== undefined` guard: `false` is a real predicate.
  if (filters?.paymentNotSent !== undefined) {
    params.set('paymentNotSent', String(filters.paymentNotSent));
  }
  // #4440 - a list of payment states, comma-separated.
  if (filters?.paymentStatus && filters.paymentStatus.length > 0) {
    params.set('paymentStatus', filters.paymentStatus.join(','));
  }
  // #2997 — boolean, same `!== undefined` guard: `false` ("exclude packed
  // orders") is a real predicate.
  if (filters?.packed !== undefined) {
    params.set('packed', String(filters.packed));
  }
  // #3527/#3528 — free text, debounced client-side before landing here.
  if (filters?.search) params.set('search', filters.search);
  // #2998 — boolean, same `!== undefined` guard as its neighbours.
  if (filters?.openReturn !== undefined) {
    params.set('openReturn', String(filters.openReturn));
  }
  // #3539 — boolean, same `!== undefined` guard as its neighbours.
  if (filters?.hasBuyerNote !== undefined) {
    params.set('hasBuyerNote', String(filters.hasBuyerNote));
  }
  if (filters?.hasUnreadBuyerMessages !== undefined) {
    params.set('hasUnreadBuyerMessages', String(filters.hasUnreadBuyerMessages));
  }
  // #4289: boolean, same `!== undefined` guard: `false` is the explicit default.
  if (filters?.hidden !== undefined) {
    params.set('hidden', String(filters.hidden));
  }
  // #3940: boolean, same `!== undefined` guard as its neighbours.
  if (filters?.giftNotAdded !== undefined) {
    params.set('giftNotAdded', String(filters.giftNotAdded));
  }
  if (filters?.giftShopRejected !== undefined) {
    params.set('giftShopRejected', String(filters.giftShopRejected));
  }
  if (filters?.withBundle !== undefined) {
    params.set('withBundle', String(filters.withBundle));
  }
  if (filters?.withGift !== undefined) {
    params.set('withGift', String(filters.withGift));
  }
  // #3532 — `tag` and `untagged` are mutually exclusive by convention.
  if (filters?.tag) params.set('tag', filters.tag);
  if (filters?.untagged !== undefined) {
    params.set('untagged', String(filters.untagged));
  }
  if (pagination?.limit !== undefined) params.set('limit', String(pagination.limit));
  if (pagination?.offset !== undefined) params.set('offset', String(pagination.offset));
  if (options?.withTotal === false) params.set('withTotal', 'false');
  const qs = params.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

function buildSummaryQuery(filters?: OrderHealthSummaryFilters): string {
  const params = new URLSearchParams();
  if (filters?.salesSpaceId) params.set('salesSpaceId', filters.salesSpaceId);
  if (filters?.sourceConnectionId) params.set('sourceConnectionId', filters.sourceConnectionId);
  if (filters?.customerId) params.set('customerId', filters.customerId);
  if (filters?.createdFrom) params.set('createdFrom', filters.createdFrom);
  if (filters?.createdTo) params.set('createdTo', filters.createdTo);
  // #2306 — only `GET /orders/sla-summary` honours this; `status-summary`
  // ignores an unknown extra param, and no caller passes it there.
  if (filters?.cancelled !== undefined) {
    params.set('cancelled', String(filters.cancelled));
  }
  if (filters?.hidden !== undefined) params.set('hidden', String(filters.hidden));
  const qs = params.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

export function createOrdersApi(request: ApiRequest, requestBlob: ApiBlobRequest): OrdersApi {
  return {
    list(filters, pagination): Promise<PaginatedOrders> {
      return request<PaginatedOrders>(`/orders${buildQuery(filters, pagination)}`);
    },
    listRows(filters, pagination): Promise<RowsPage<OrderRecord>> {
      return request<RowsPage<OrderRecord>>(
        `/orders${buildQuery(filters, pagination, { withTotal: false })}`,
      );
    },
    count(filters, init): Promise<PaginatedTotal> {
      // Neither pagination nor sort: the answer depends on membership alone,
      // which is what lets one cached count serve every page AND every column
      // ordering of a result set. Stripped here as well as in the query key so
      // the URL matches what the key claims about it - the backend accepts and
      // ignores both, but sending them would make two identical answers look
      // like two different requests in a log (#2957 review, I3).
      return request<PaginatedTotal>(
        `/orders/count${buildQuery(orderMembershipFilters(filters))}`,
        init,
      );
    },
    statusSummary(filters): Promise<OrderHealthSummary> {
      return request<OrderHealthSummary>(`/orders/status-summary${buildSummaryQuery(filters)}`);
    },
    slaSummary(filters): Promise<OrderSlaSummary> {
      return request<OrderSlaSummary>(`/orders/sla-summary${buildSummaryQuery(filters)}`);
    },
    lifecycleSummary(filters): Promise<OrderLifecyclePhaseSummary> {
      return request<OrderLifecyclePhaseSummary>(
        `/orders/lifecycle-summary${buildSummaryQuery(filters)}`,
      );
    },
    pipelineSummary(filters): Promise<OrderPipelineSummary> {
      const params = new URLSearchParams();
      if (filters?.from) params.set('from', filters.from);
      if (filters?.to) params.set('to', filters.to);
      const qs = params.toString();
      return request<OrderPipelineSummary>(
        `/orders/pipeline-summary${qs.length > 0 ? `?${qs}` : ''}`,
      );
    },
    getById(internalOrderId): Promise<OrderRecord> {
      return request<OrderRecord>(`/orders/${internalOrderId}`);
    },
    retryDestination(internalOrderId, destinationConnectionId): Promise<RetryOrderDestinationResult> {
      return request<RetryOrderDestinationResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/destinations/${encodeURIComponent(destinationConnectionId)}/retry`,
        { method: 'POST' },
      );
    },
    retryShippingNoticeTracking(internalOrderId): Promise<RetryShippingNoticeTrackingResult> {
      return request<RetryShippingNoticeTrackingResult>(
        `/shipments/orders/${encodeURIComponent(internalOrderId)}/retry-tracking`,
        { method: 'POST' },
      );
    },
    retryPaymentWriteback(internalOrderIds): Promise<PaymentWritebackRetryResult> {
      return request<PaymentWritebackRetryResult>('/orders/payment-writeback/retry', {
        method: 'POST',
        body: JSON.stringify({ internalOrderIds }),
      });
    },
    markPaymentWritebackHandled(internalOrderIds): Promise<PaymentWritebackHandledResult> {
      return request<PaymentWritebackHandledResult>('/orders/payment-writeback/handled', {
        method: 'POST',
        body: JSON.stringify({ internalOrderIds }),
      });
    },
    getUnmatchedLines(internalOrderId): Promise<UnmatchedLinesResult> {
      return request<UnmatchedLinesResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/unmatched-lines`,
      );
    },
    matchUnmatchedOffer(internalOrderId, input): Promise<UnmatchedLinesWriteResult> {
      return request<UnmatchedLinesWriteResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/unmatched-lines/match`,
        { method: 'POST', body: JSON.stringify(input) },
      );
    },
    acceptUnmatchedLines(internalOrderId, lines): Promise<UnmatchedLinesWriteResult> {
      return request<UnmatchedLinesWriteResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/unmatched-lines/accept`,
        { method: 'POST', body: JSON.stringify({ lines }) },
      );
    },
    undoUnmatchedAcceptance(internalOrderId): Promise<UnmatchedLinesWriteResult> {
      return request<UnmatchedLinesWriteResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/unmatched-lines/accept`,
        { method: 'DELETE' },
      );
    },
    retryRouting(internalOrderId): Promise<RetryOrderRoutingResult> {
      return request<RetryOrderRoutingResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/retry-routing`,
        { method: 'POST' },
      );
    },
    sendToPacking(internalOrderId, options = {}): Promise<SendOrderToPackingResult> {
      return request<SendOrderToPackingResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/send-to-packing`,
        { method: 'POST', body: JSON.stringify(options) },
      );
    },
    async bulkSendToPacking(orderIds, options = {}): Promise<BulkSendOrdersToPackingResult> {
      // The backend routes every order inside the request, so it takes small
      // batches; send them one after another and answer with one merged result.
      const ids = [...new Set(orderIds)];
      const merged: BulkSendOrdersToPackingResult = {
        total: 0,
        routed: 0,
        alreadyRouted: 0,
        held: 0,
        skipped: 0,
        refused: 0,
        notFound: 0,
        failed: 0,
        results: [],
      };
      for (let start = 0; start < ids.length; start += SEND_TO_PACKING_BULK_MAX) {
        let part: BulkSendOrdersToPackingResult;
        try {
          part = await request<BulkSendOrdersToPackingResult>('/orders/bulk/send-to-packing', {
            method: 'POST',
            body: JSON.stringify({
              orderIds: ids.slice(start, start + SEND_TO_PACKING_BULK_MAX),
              ...options,
            }),
          });
        } catch (error) {
          // Nothing sent yet: the request failed as a whole. Otherwise earlier
          // batches already went to packing, so report them and fail only the rest.
          if (start === 0) throw error;
          const rest = ids.slice(start);
          merged.total += rest.length;
          merged.failed += rest.length;
          merged.results.push(
            ...rest.map((orderId) => ({ orderId, outcome: 'failed' as const, reason: 'not-sent' })),
          );
          break;
        }
        merged.total += part.total;
        merged.routed += part.routed;
        merged.alreadyRouted += part.alreadyRouted;
        merged.held += part.held;
        merged.skipped += part.skipped;
        merged.refused += part.refused;
        merged.notFound += part.notFound;
        merged.failed += part.failed;
        merged.results.push(...part.results);
      }
      return merged;
    },
    markPacked(internalOrderId): Promise<OrderRecord> {
      return request<OrderRecord>(`/orders/${encodeURIComponent(internalOrderId)}/packed`, {
        method: 'POST',
      });
    },
    markBuyerNoteRead(internalOrderId): Promise<OrderRecord> {
      return request<OrderRecord>(
        `/orders/${encodeURIComponent(internalOrderId)}/buyer-note/read`,
        { method: 'POST' },
      );
    },
    recheckSourceChange(internalOrderId): Promise<SourceChangeResult> {
      return request<SourceChangeResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/source-change/recheck`,
        { method: 'POST' },
      );
    },
    acceptSourceChange(internalOrderId): Promise<SourceChangeResult> {
      return request<SourceChangeResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/source-change/accept`,
        { method: 'POST' },
      );
    },
    unmarkPacked(internalOrderId): Promise<OrderRecord> {
      return request<OrderRecord>(`/orders/${encodeURIComponent(internalOrderId)}/packed`, {
        method: 'DELETE',
      });
    },
    placeHold(internalOrderId, body): Promise<PlaceOrderHoldResult> {
      return request<PlaceOrderHoldResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/holds`,
        { method: 'POST', body: JSON.stringify(body) },
      );
    },
    cancelOrder(internalOrderId, body): Promise<CancelOrderResult> {
      return request<CancelOrderResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/cancel`,
        { method: 'POST', body: JSON.stringify(body) },
      );
    },
    confirmOrderChange(internalOrderId, changeId, body): Promise<ConfirmOrderChangeResult> {
      return request<ConfirmOrderChangeResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/changes/${encodeURIComponent(changeId)}/confirm`,
        { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) },
      );
    },
    editOrderAddress(internalOrderId, body): Promise<OrderEditResult> {
      return request<OrderEditResult>(`/orders/${encodeURIComponent(internalOrderId)}/edits/address`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    editOrderLines(internalOrderId, body): Promise<OrderEditResult> {
      return request<OrderEditResult>(`/orders/${encodeURIComponent(internalOrderId)}/edits/lines`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    editOrderDeliveryMethod(internalOrderId, body): Promise<OrderEditResult> {
      return request<OrderEditResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/edits/delivery-method`,
        { method: 'POST', body: JSON.stringify(body) },
      );
    },
    editOrderDiscount(internalOrderId, body): Promise<OrderDiscountResult> {
      return request<OrderDiscountResult>(`/orders/${encodeURIComponent(internalOrderId)}/edits/discount`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getOrderEdits(internalOrderId): Promise<OrderEditsView | null> {
      return request<OrderEditsView | null>(`/orders/${encodeURIComponent(internalOrderId)}/edits`);
    },
    listOrderChanges(internalOrderId): Promise<OrderChangeView[]> {
      return request<OrderChangeView[]>(`/orders/${encodeURIComponent(internalOrderId)}/changes`);
    },
    recordRefund(internalOrderId, body): Promise<OrderRefundRecord> {
      return request<OrderRefundRecord>(`/orders/${encodeURIComponent(internalOrderId)}/refunds`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    listRefunds(internalOrderId): Promise<OrderRefundRecord[]> {
      return request<OrderRefundRecord[]>(`/orders/${encodeURIComponent(internalOrderId)}/refunds`);
    },
    releaseHold(internalOrderId, holdId, body): Promise<ReleaseOrderHoldResult> {
      return request<ReleaseOrderHoldResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/holds/${encodeURIComponent(holdId)}/release`,
        { method: 'POST', body: JSON.stringify(body) },
      );
    },
    listLineCosts(internalOrderId): Promise<OrderLineCostsResult> {
      return request<OrderLineCostsResult>(
        `/orders/${encodeURIComponent(internalOrderId)}/line-costs`,
      );
    },
    listNotes(internalOrderId): Promise<OrderNote[]> {
      return request<OrderNote[]>(`/orders/${encodeURIComponent(internalOrderId)}/notes`);
    },
    listDocumentEmails(internalOrderId): Promise<OrderDocumentEmailEntry[]> {
      return request<OrderDocumentEmailEntry[]>(
        `/orders/${encodeURIComponent(internalOrderId)}/document-emails`,
      );
    },
    async listNoteTimeline(internalOrderId): Promise<OrderNoteTimelineEntry[]> {
      const raw = await request<unknown>(
        `/orders/${encodeURIComponent(internalOrderId)}/notes/timeline`,
      );
      return parseOrderNoteTimeline(raw);
    },
    createNote(internalOrderId, body): Promise<OrderNote> {
      return request<OrderNote>(`/orders/${encodeURIComponent(internalOrderId)}/notes`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    updateNote(internalOrderId, noteId, body): Promise<OrderNote> {
      return request<OrderNote>(
        `/orders/${encodeURIComponent(internalOrderId)}/notes/${encodeURIComponent(noteId)}`,
        { method: 'PUT', body: JSON.stringify(body) },
      );
    },
    deleteNote(internalOrderId, noteId): Promise<void> {
      return request<void>(
        `/orders/${encodeURIComponent(internalOrderId)}/notes/${encodeURIComponent(noteId)}`,
        { method: 'DELETE' },
      );
    },
    pinNote(internalOrderId, noteId): Promise<OrderNote> {
      return request<OrderNote>(
        `/orders/${encodeURIComponent(internalOrderId)}/notes/${encodeURIComponent(noteId)}/pin`,
        { method: 'POST' },
      );
    },
    unpinNote(internalOrderId, noteId): Promise<OrderNote> {
      return request<OrderNote>(
        `/orders/${encodeURIComponent(internalOrderId)}/notes/${encodeURIComponent(noteId)}/pin`,
        { method: 'DELETE' },
      );
    },
    listTags(): Promise<OrderTag[]> {
      return request<OrderTag[]>('/order-tags');
    },
    createTag(name, color): Promise<OrderTag> {
      return request<OrderTag>('/order-tags', {
        method: 'POST',
        body: JSON.stringify({ name, color }),
      });
    },
    updateTag(tagId, patch): Promise<OrderTag> {
      return request<OrderTag>(`/order-tags/${encodeURIComponent(tagId)}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
    },
    deleteTag(tagId): Promise<void> {
      return request<void>(`/order-tags/${encodeURIComponent(tagId)}`, { method: 'DELETE' });
    },
    bulkAssignTag(tagId, orderIds): Promise<BulkAssignOrderTagResult> {
      return request<BulkAssignOrderTagResult>(
        `/order-tags/${encodeURIComponent(tagId)}/bulk-assign`,
        { method: 'POST', body: JSON.stringify({ orderIds }) },
      );
    },
    bulkRemoveTag(tagId, orderIds): Promise<BulkRemoveOrderTagResult> {
      return request<BulkRemoveOrderTagResult>(
        `/order-tags/${encodeURIComponent(tagId)}/bulk-remove`,
        { method: 'POST', body: JSON.stringify({ orderIds }) },
      );
    },
    bulkCancelOrders(body): Promise<BulkCancelOrdersResult> {
      return request<BulkCancelOrdersResult>('/orders/bulk/cancel', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    bulkMarkBuyerNoteRead(orderIds): Promise<BulkBuyerNoteReadResult> {
      return request<BulkBuyerNoteReadResult>('/orders/bulk/buyer-note/read', {
        method: 'POST',
        body: JSON.stringify({ orderIds }),
      });
    },
    assignTag(internalOrderId, tagId): Promise<void> {
      return request<void>(`/orders/${encodeURIComponent(internalOrderId)}/tags`, {
        method: 'POST',
        body: JSON.stringify({ tagId }),
      });
    },
    unassignTag(internalOrderId, tagId): Promise<void> {
      return request<void>(
        `/orders/${encodeURIComponent(internalOrderId)}/tags/${encodeURIComponent(tagId)}`,
        { method: 'DELETE' },
      );
    },
    listOrderTags(internalOrderId): Promise<string[]> {
      return request<string[]>(`/orders/${encodeURIComponent(internalOrderId)}/tags`);
    },
    listColumnPresets(): Promise<OrderColumnPreset[]> {
      return request<OrderColumnPreset[]>('/orders/column-presets');
    },
    getWorkspaceDefaultColumnPreset(): Promise<OrderColumnPreset | null> {
      return request<OrderColumnPreset | null>('/orders/column-presets/workspace-default');
    },
    createColumnPreset(name, columns): Promise<OrderColumnPreset> {
      return request<OrderColumnPreset>('/orders/column-presets', {
        method: 'POST',
        body: JSON.stringify({ name, columns }),
      });
    },
    updateColumnPreset(id, patch): Promise<OrderColumnPreset> {
      return request<OrderColumnPreset>(`/orders/column-presets/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
    },
    deleteColumnPreset(id): Promise<void> {
      return request<void>(`/orders/column-presets/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },
    setWorkspaceDefaultColumnPreset(columns): Promise<OrderColumnPreset> {
      return request<OrderColumnPreset>('/orders/column-presets/workspace-default', {
        method: 'PUT',
        body: JSON.stringify({ columns }),
      });
    },
    requestExport(body): Promise<OrderExportRun> {
      return request<OrderExportRun>('/orders/export', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getExportRun(runId): Promise<OrderExportRun> {
      return request<OrderExportRun>(`/orders/export/${encodeURIComponent(runId)}`);
    },
    downloadExport(runId): Promise<Blob> {
      return requestBlob(`/orders/export/${encodeURIComponent(runId)}/download`);
    },
  };
}
