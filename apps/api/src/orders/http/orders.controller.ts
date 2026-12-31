/**
 * Orders Controller
 *
 * HTTP REST API endpoints for order record read operations. Provides endpoints
 * for listing order records with filters and retrieving individual orders.
 *
 * @module apps/api/src/orders/http
 *
 * ## The reads are `@Roles('admin', 'operator', 'viewer')`, not `@AnyRole()` (#2413)
 *
 * **This is the route that decides whether story A5 is real.** `OrderRecordResponseDto.
 * orderSnapshot` is emitted by the shared `toDto` on both `GET /orders` and
 * `GET /orders/:internalOrderId`, and under the default `OL_STORE_PII=true`
 * that snapshot carries the buyer's name, email and both un-redacted addresses
 * (`OrderRecordService` redacts only when PII storage is off). So a `packer`
 * left on `@AnyRole()` here would reach a **superset** of `GET /customers/:id`,
 * and narrowing `CustomersController` alone would have made A5 nominal rather
 * than true — the customer register closed and the same data reachable one
 * route over. Found by review, not by the acceptance criterion, which names the
 * customer register only.
 *
 * The three summary routes carry no PII, and are narrowed with the rest for one
 * reason: the exclusion is **the order REGISTER**, not a per-field judgement
 * about each of its projections, and a register split down the middle is a rule
 * nobody can apply to the next route added here.
 *
 * ## What the bench reads instead
 *
 * The packer needs the parcel in front of them. They reach it **through the
 * work**, not through this register: #2416/#2418 own a work-scoped read that
 * projects only what a bench must see. That is the same shape as the invoice
 * consequence recorded on `InvoicingController`, and it is the right one — a
 * narrow role reaching an order through the work it is packing cannot enumerate
 * the order book. Until that read exists, the bench sees no order data at all,
 * which is the fail-closed direction and costs nothing today because the bench
 * body is still a placeholder.
 *
 * See `docs/plans/implementation-plan-bench-packer-role-idle-lock-handover.md`
 * § 2.3 and § 2.4.
 */
import {
  BUYER_BLOCKLIST_SERVICE_TOKEN,
  IBuyerBlocklistService,
  type BuyerBlocklistEntry,
} from '@openlinker/core/customers';
import {
  Controller,
  Get,
  Post,
  Delete,
  Patch,
  Query,
  Param,
  Body,
  HttpCode,
  HttpStatus,
  ServiceUnavailableException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  UnprocessableEntityException,
  Inject,
  ParseUUIDPipe,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiTags,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedErrorBody, codedHttpError } from '../../common/errors/coded-http.exception';
import { orderCancellationNotFound, orderNotFound } from './orders-errors';
import { toShippingNoticeDtos } from './shipping-notice.mapper';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../auth/auth.types';
import { hasPermission } from '../../auth/has-permission';
import {
  OrderRecordRepositoryPort,
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_DESTINATION_RETRY_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  IOrderRecordService,
  OrderRecordNotFoundException,
  NoBuyerNoteException,
  OrderDestinationNotFoundException,
  OrderDestinationNotRetryableException,
  OrderDestinationHandledByRoutingException,
  MissingSourceExternalIdException,
  IOrderDestinationRetryService,
  ORDER_HOLD_SERVICE_TOKEN,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
  ORDER_ROUTING_RETRY_SERVICE_TOKEN,
  OrderAlreadyOnHoldError,
  OrderHoldContendedError,
  OrderHoldNotFoundError,
  HoldAlreadyReleasedError,
  HoldReleaseNoteRequiredError,
  HoldReleaseNotPermittedError,
  deriveSlaState,
  deriveOrderDisplayStatus,
  readOrderParcel,
  readOrderParcelContext,
  MULTIPACK_WITHOUT_BUNDLE_REASON_CODE,
  IOrderHoldService,
  IOrderProvisioningResumeService,
  IOrderRoutingRetryService,
  type OrderRoutingRetryRefusal,
  ORDER_TEST_FIXTURE_SERVICE_TOKEN,
  IOrderTestFixtureService,
  RefundCeilingExceededException,
  RefundRecordContendedException,
  RefundLockUnavailableException,
  TestFixturesDisabledException,
  classifyBuyerNoteForList,
  buildBuyerNotePreview,
} from '@openlinker/core/orders';
import type {
  OrderRecord,
  OrderRecordFilters,
  OrderSyncStatus,
  SyncAttempt,
  OrderHold,
  OrderProvisioningResumeResult,
} from '@openlinker/core/orders';
import {
  ISalesDocumentViewService,
  SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
  PAYMENT_WRITEBACK_SERVICE_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
  deriveOrderRefundState,
  type IOrderRefundService,
  isPaymentWritebackProblem,
  type IPaymentWritebackService,
} from '@openlinker/core/orders';
import { INVOICE_SERVICE_TOKEN, IInvoiceService } from '@openlinker/core/invoicing';
import { Logger } from '@openlinker/shared/logging';
import type { KnownApiErrorCode } from '@openlinker/shared/errors';
import type { InvoiceRecord } from '@openlinker/core/invoicing';
import {
  RESERVATION_SHORTFALL_SERVICE_TOKEN,
  type IReservationShortfallService,
  type ReservationShortfallEpisode,
} from '@openlinker/core/inventory';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  IFulfillmentRoutingService,
  DELIVERY_RIDER_SERVICE_TOKEN,
  IDeliveryRiderService,
} from '@openlinker/core/mappings';
import type {
  FulfillmentRoutingResolution,
  DeliveryRiderInput,
  DeliveryRiderResolution,
} from '@openlinker/core/mappings';
import {
  deriveOrderLifecyclePhase,
  DEFAULT_LIFECYCLE_AUTHORITY,
} from '@openlinker/core/order-lifecycle';
import type { OrderLifecyclePhase } from '@openlinker/core/order-lifecycle';
import {
  SHIPMENT_QUERY_SERVICE_TOKEN,
  carrierRefusalText,
  toParcelFacts,
  type IShipmentQueryService,
  type Shipment,
  type ShipmentStatus,
} from '@openlinker/core/shipping';
import {
  FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
  type IFulfillmentWorkQueryService,
  type OrderWorkSummary,
} from '@openlinker/core/fulfillment';
import {
  RETURNS_SERVICE_TOKEN,
  type IReturnsService,
  type OpenReturnOrderSummary,
} from '@openlinker/core/returns';
import {
  PROMOTION_APPLICATION_LOG_TOKEN,
  type PromotionApplicationLogPort,
} from '@openlinker/core/promotions';
import {
  ORDER_CHANGE_SERVICE_TOKEN,
  ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN,
  ORDER_TAG_SERVICE_TOKEN,
  type IOrderChangeService,
  type IOrderSourceAmendmentEffectsService,
  type OrderChange,
  type IOrderTagService,
  type SourceAmendmentReconcileResult,
} from '@openlinker/core/orders';
import { SourceChangeResultResponseDto } from './dto/source-change-result-response.dto';
import {
  ORDER_CANCELLATION_SERVICE_TOKEN,
  type IOrderCancellationService,
} from '../application/interfaces/order-cancellation.service.interface';
import {
  ORDER_EDIT_SERVICE_TOKEN,
  type IOrderEditService,
} from '../application/interfaces/order-edit.service.interface';
import {
  CancelCorrectionFailedError,
  OrderCancellationInvalidReasonError,
  OrderCancellationNoteRequiredError,
  OrderCancellationNotFoundError,
  OrderCancellationRefusedError,
} from '../application/errors/order-cancellation.errors';
import type {
  CancelOrderResult,
  ConfirmOrderChangeResult,
} from '../application/types/order-cancellation.types';
import { OrderChangeResponseDto } from './dto/order-change-response.dto';
import { SetGiftOrderDto } from './dto/set-gift-order.dto';
import { readDiscountCorrectionLines } from '../application/services/order-edits-view';
import {
  CancelOrderRequestDto,
  ConfirmOrderChangeRequestDto,
} from './dto/cancel-order-request.dto';
import type { CancelCorrectionProposalLineDto } from './dto/cancel-order-response.dto';
import {
  CancelOrderResponseDto,
  ConfirmOrderChangeResponseDto,
} from './dto/cancel-order-response.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import {
  SourceFulfillmentResponseDto,
  toSourceFulfillmentDto,
} from './dto/source-fulfillment-response.dto';
import {
  SOURCE_FULFILLMENT_STATUS_SERVICE_TOKEN,
  type ISourceFulfillmentStatusService,
} from '../application/interfaces/source-fulfillment-status.service.interface';
import { CountOrdersQueryDto } from './dto/count-orders-query.dto';
import { PaginatedTotalResponseDto } from '../../common/dto/paginated-total-response.dto';
import { OrderHealthSummaryQueryDto } from './dto/order-health-summary-query.dto';
import { OrderHealthSummaryResponseDto } from './dto/order-health-summary-response.dto';
import {
  PaymentWritebackActionRequestDto,
  PaymentWritebackHandledResponseDto,
  PaymentWritebackRetryResponseDto,
} from './dto/payment-writeback-action.dto';
import { OrderSlaSummaryResponseDto } from './dto/order-sla-summary-response.dto';
import { OrderSlaSummaryQueryDto } from './dto/order-sla-summary-query.dto';
import { OrderPipelineSummaryQueryDto } from './dto/order-pipeline-summary-query.dto';
import { OrderPipelineSummaryResponseDto } from './dto/order-pipeline-summary-response.dto';
import { OrderLifecyclePhaseSummaryResponseDto } from './dto/order-lifecycle-phase-summary-response.dto';
import {
  OrderRecordResponseDto,
  type OrderBundleLineDto,
  type OrderMultipackHoldDto,
} from './dto/order-record-response.dto';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  PRODUCTS_SERVICE_TOKEN,
  type IBundleDefinitionService,
  type IProductsService,
} from '@openlinker/core/products';
import type { OrderSyncStatusResponseDto } from './dto/order-sync-status-response.dto';
import type { SyncAttemptResponseDto } from './dto/sync-attempt-response.dto';
import { PaginatedOrdersResponseDto } from './dto/paginated-orders-response.dto';
import { RetryOrderDestinationResponseDto } from './dto/retry-order-destination-response.dto';
import { RetryOrderRoutingResponseDto } from './dto/retry-order-routing-response.dto';
import {
  SendOrderToPackingRequestDto,
  SendOrderToPackingResultDto,
  toSendOrderToPackingResultDto,
} from './dto/send-order-to-packing.dto';
import {
  SEND_ORDER_TO_PACKING_SERVICE_TOKEN,
  type ISendOrderToPackingService,
} from '../application/interfaces/send-order-to-packing.service.interface';
import { PlaceOrderHoldRequestDto } from './dto/place-order-hold-request.dto';
import { MarkPreRolloutEraResponseDto } from './dto/mark-pre-rollout-era-response.dto';
import { ReleaseOrderHoldRequestDto } from './dto/release-order-hold-request.dto';
import type { OrderHoldDto, ProvisioningResumeDto } from './dto/order-hold-response.dto';
import {
  PlaceOrderHoldResponseDto,
  ReleaseOrderHoldResponseDto,
} from './dto/order-hold-response.dto';
import type { OrderInvoiceProjectionDto } from './dto/order-invoice-projection.dto';
import type { OrderReservationShortfallDto } from './dto/order-reservation-shortfall.dto';
import type { OrderHandledInOpenLinkerDto } from './dto/order-handled-in-openlinker.dto';
import type { OrderOpenReturnDto } from './dto/order-open-return.dto';
import {
  SalesDocumentViewResponseDto,
  toSalesDocumentViewDto,
} from './dto/sales-document-view-response.dto';
import type { OrderDeliveryResolutionDto } from './dto/order-delivery-resolution.dto';
import { ParcelProfileResponseDto } from '../../mappings/http/dto/routing-rule-response.dto';
import type { OrderDeliveryRiderDto } from './dto/order-delivery-rider.dto';
import {
  FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN,
  type IFulfillmentParcelClosureNotifier,
} from '../../fulfillment/application/interfaces/fulfillment-parcel-closure-notifier.service.interface';
import { toSalesDocumentBlockParamsDto } from './dto/sales-document-block-params.dto';

/**
 * The one DTO-to-filters mapping this list has (#2944).
 *
 * Shared by `GET /orders` and `GET /orders/count`, so the count cannot apply a
 * different filter set than the page. `OmitType` already keeps the two query
 * SURFACES identical and `buildFilteredQuery` keeps the two SQL predicates
 * identical; this closes the step in between, which was a hand-copied second
 * object literal and therefore the same drift class one layer up.
 *
 * Three params are renamed on the way through, each because the repository
 * filter names the full axis while the query param carries the operator-facing
 * short form: `phase` -> `lifecyclePhase` (#2309), `attention` -> `omsAttention`
 * (#2353), `hold` -> `activeHoldReason` (#2342).
 *
 * `sort` and `dir` are read off the query rather than dropped, because the
 * repository takes them on the same object; `countMany` ignores them, which is
 * why `CountOrdersQueryDto` may accept them harmlessly.
 */
export function toOrderRecordFilters(
  query: CountOrdersQueryDto & Partial<Pick<ListOrdersQueryDto, 'sort' | 'dir'>>
): OrderRecordFilters {
  return {
    sourceConnectionId: query.sourceConnectionId,
    salesSpaceId: query.salesSpaceId,
    syncStatus: query.syncStatus,
    customerId: query.customerId,
    createdFrom: query.createdFrom ? new Date(query.createdFrom) : undefined,
    createdTo: query.createdTo ? new Date(query.createdTo) : undefined,
    recordStatus: query.recordStatus,
    health: query.health,
    displayStatus: query.orderStatus,
    sort: query.sort,
    dir: query.dir,
    dueBefore: query.dueBefore ? new Date(query.dueBefore) : undefined,
    slaState: query.slaState,
    fulfillmentState: query.fulfillmentState,
    salesDocumentBlocked: query.salesDocumentBlocked,
    destinationRoutingBlocked: query.destinationRoutingBlocked,
    waitingInOpenLinker: query.waitingInOpenLinker,
    onPackBench: query.onPackBench,
    cancelled: query.cancelled,
    lifecyclePhase: query.phase,
    taxRateConflict: query.taxRateConflict,
    omsAttention: query.attention,
    withGift: query.withGift,
    withBundle: query.withBundle,
    giftShopRejected: query.giftShopRejected,
    omsAttentionReason: query.attentionReason,
    paymentNotSent: query.paymentNotSent,
    paymentStatus: query.paymentStatus,
    activeHoldReason: query.hold,
    packed: query.packed,
    hasBuyerNote: query.hasBuyerNote,
    hasUnreadBuyerMessages: query.hasUnreadBuyerMessages,
    hidden: query.hidden,
    search: query.search,
    tagId: query.tag,
    untagged: query.untagged,
  };
}

/**
 * #2441 review I-1 - `?cancelled=` (#2306) and `?phase=` (#2309) are two filters over
 * the SAME fact: the lifecycle `CASE`'s top arm is `cancelledAt IS NOT NULL`, so
 * `phase=cancelled` IS `cancelled=true`. ANDed, a contradictory pair is structurally
 * empty for every row in the table - which reads to an operator as "no orders match"
 * rather than "these two filters cannot both hold", and beside a non-zero summary count
 * it is exactly the "the number and the rows disagree" failure the wave's
 * `total = Sigma buckets` design exists to prevent. Reject naming the conflict instead.
 *
 * Shared by `GET /orders` and `GET /orders/count` (#2944): the two must refuse the
 * identical pairs, or the list would 400 while the count answered a number for a
 * filter combination that can never match a row.
 */
function assertCancelledPhaseAgree(
  cancelled: boolean | undefined,
  phase: OrderLifecyclePhase | undefined
): void {
  if (cancelled === undefined || phase === undefined) return;
  const phaseIsCancelled = phase === 'cancelled';
  if (phaseIsCancelled === cancelled) return;
  throw codedHttpError(
    HttpStatus.BAD_REQUEST,
    'ORDER_FILTERS_CONTRADICTORY',
    phaseIsCancelled
      ? '?phase=cancelled contradicts ?cancelled=false: the cancelled phase IS the cancelled ' +
          'set, so this pair can never match a row. Omit ?cancelled, or pass ?cancelled=true.'
      : `?phase=${phase} contradicts ?cancelled=true: only ?phase=cancelled can match a ` +
          'cancelled order, so this pair can never match a row. Omit ?cancelled, or pass ' +
          '?cancelled=false.',
    { phase, cancelled }
  );
}

/**
 * Enriches the pure DTO-to-filters mapping with the two cross-context axes
 * that `orders` cannot resolve on its own (#3528, #2998): both `shipping` and
 * `returns` already depend on `orders`, so `orders` must not import either
 * back — the resolution happens HERE, in the interface layer, and the result
 * is a plain id list handed to `OrderRecordFilters`.
 *
 * Shared by `GET /orders` and `GET /orders/count`, for the same reason
 * `toOrderRecordFilters` is shared: a filter resolved differently between the
 * page and its count reads as a data bug rather than a query bug.
 *
 * Best-effort on both axes: a failed cross-context read must not fail the
 * whole list — it degrades to "this widening did not apply this time" rather
 * than a 500 on `/orders`.
 */
export async function enrichCrossContextFilters(
  filters: OrderRecordFilters,
  query: { search?: string; openReturn?: boolean; giftNotAdded?: boolean },
  shipmentQuery: IShipmentQueryService,
  returnsService: IReturnsService,
  logger: Logger,
  promotionLog?: PromotionApplicationLogPort
): Promise<OrderRecordFilters> {
  const enriched: OrderRecordFilters = { ...filters };

  if (query.search !== undefined && query.search.trim().length > 0) {
    try {
      const { items } = await shipmentQuery.list(
        { trackingNumber: query.search.trim() },
        { limit: 50, offset: 0 }
      );
      const ids = [...new Set(items.map((shipment) => shipment.orderId))];
      if (ids.length > 0) {
        enriched.searchTrackingOrderIds = ids;
      }
    } catch (error) {
      logger.warn(
        `Failed to resolve a tracking-number search widening; continuing with text search only: ${String(
          (error as Error).message
        )}`
      );
    }
  }

  if (query.openReturn !== undefined) {
    enriched.hasOpenReturn = query.openReturn;
    try {
      enriched.openReturnOrderIds = await returnsService.listOpenReturnOrderIds();
    } catch (error) {
      logger.error(
        'Failed to resolve open-return order ids for the ?openReturn= filter',
        (error as Error).stack
      );
      enriched.openReturnOrderIds = [];
    }
  }

  if (query.giftNotAdded !== undefined && promotionLog !== undefined) {
    enriched.giftNotAdded = query.giftNotAdded;
    try {
      enriched.giftNotAddedOrderIds =
        await promotionLog.findOrderIdsNeedingAttention(GIFT_NOT_ADDED_ID_LIMIT);
    } catch (error) {
      logger.error(
        'Failed to resolve gift-not-added order ids for the ?giftNotAdded= filter',
        (error as Error).stack
      );
      enriched.giftNotAddedOrderIds = [];
    }
  }

  return enriched;
}

/** The goods are gone, whatever the rollup says. */
const LEFT_STATUSES: ReadonlySet<ShipmentStatus> = new Set(['dispatched', 'in-transit', 'delivered']);

/** Ceiling on the gift-not-added id list handed to the order query (#3935). */
const GIFT_NOT_ADDED_ID_LIMIT = 5000;

/** Widest window `GET /orders/pipeline-summary` accepts; the Start page asks for one local day. */
const MAX_PIPELINE_SUMMARY_RANGE_DAYS = 7;
const MAX_PIPELINE_SUMMARY_RANGE_MS = MAX_PIPELINE_SUMMARY_RANGE_DAYS * 24 * 60 * 60 * 1000;

/**
 * The 409 `error` code for each routing-retry refusal (#3558). Upper-snake, the
 * shape `ORDER_ALREADY_ON_HOLD` and `NO_BUYER_NOTE` already use on this
 * controller, so a client reads one error shape across `/orders`.
 */
const ROUTING_RETRY_REFUSAL_ERROR_CODES: Record<OrderRoutingRetryRefusal, KnownApiErrorCode> = {
  'not-held': 'ROUTING_RETRY_NOT_HELD',
  'not-retryable': 'ROUTING_RETRY_NOT_RETRYABLE',
  'no-router': 'ROUTING_RETRY_NO_ROUTER',
};

@ApiBearerAuth()
@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  private readonly logger = new Logger(OrdersController.name);

  constructor(
    @Inject(RESERVATION_SHORTFALL_SERVICE_TOKEN)
    private readonly reservationShortfalls: IReservationShortfallService,
    @Inject(ORDER_RECORD_REPOSITORY_TOKEN)
    private readonly orderRecordRepository: OrderRecordRepositoryPort,
    // #2287: the packed writes go through the SERVICE, not the repository port
    // this controller injects for its reads. The two guarded statements plus
    // the re-read that tells "already packed" from "no such order" are one
    // policy, and it belongs in the application layer where the other writers
    // (`markCancelled`, `markSalesDocumentBlock`) already live.
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecordService: IOrderRecordService,
    @Inject(ORDER_DESTINATION_RETRY_SERVICE_TOKEN)
    private readonly destinationRetryService: IOrderDestinationRetryService,
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoiceService: IInvoiceService,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly fulfillmentRouting: IFulfillmentRoutingService,
    @Inject(DELIVERY_RIDER_SERVICE_TOKEN)
    private readonly deliveryRider: IDeliveryRiderService,
    // #3365 - the marketplace's own answer about an order's fulfilment. An
    // app-layer composition (order record + identifier mapping + the source
    // adapter), the RateLimitStatusService shape.
    @Inject(SOURCE_FULFILLMENT_STATUS_SERVICE_TOKEN)
    private readonly sourceFulfillment: ISourceFulfillmentStatusService,
    // #2341 — holds are reached ONLY through the service seam. The intra-context
    // `OrderHoldRepositoryPort` is deliberately absent from the barrel (#2338).
    @Inject(ORDER_HOLD_SERVICE_TOKEN)
    private readonly holdService: IOrderHoldService,
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly provisioningResume: IOrderProvisioningResumeService,
    @Inject(ORDER_ROUTING_RETRY_SERVICE_TOKEN)
    private readonly routingRetry: IOrderRoutingRetryService,
    @Inject(SEND_ORDER_TO_PACKING_SERVICE_TOKEN)
    private readonly sendToPackingService: ISendOrderToPackingService,
    @Inject(SALES_DOCUMENT_VIEW_SERVICE_TOKEN)
    private readonly salesDocumentView: ISalesDocumentViewService,
    // #2855 — test-fixture-only writes, never called against real order data.
    @Inject(ORDER_TEST_FIXTURE_SERVICE_TOKEN)
    private readonly testFixtureService: IOrderTestFixtureService,
    // #3528 — tracking-number search resolves a shipment's owning order
    // BEFORE `orders` is asked; see `toOrderRecordFilters`'s docblock.
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipmentQuery: IShipmentQueryService,
    // #2998 — the "open return" badge + filter; `returns` may not import
    // `orders` back, so the composition happens here.
    @Inject(PROMOTION_APPLICATION_LOG_TOKEN)
    private readonly promotionLog: PromotionApplicationLogPort,
    @Inject(RETURNS_SERVICE_TOKEN)
    private readonly returnsService: IReturnsService,
    // #3482 — the packing stage of an order OpenLinker handles itself. `orders`
    // may not import `fulfillment` work rows directly; the read crosses the
    // service seam, one batch per page.
    @Inject(FULFILLMENT_WORK_QUERY_SERVICE_TOKEN)
    private readonly fulfillmentWork: IFulfillmentWorkQueryService,
    // #3624 - the bundle lines' component names and "older composition" flag.
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(BUNDLE_DEFINITION_SERVICE_TOKEN)
    private readonly bundleDefinitions: IBundleDefinitionService,
    // #3532 — the tag ids rendered as the third line of the identity cell.
    @Inject(ORDER_TAG_SERVICE_TOKEN)
    private readonly tagService: IOrderTagService,
    // #3540 - the open-amendment fact behind the derived `amending` phase, and
    // the operator cancel. Both reach their records through service seams.
    @Inject(ORDER_CHANGE_SERVICE_TOKEN)
    private readonly orderChanges: IOrderChangeService,
    @Inject(ORDER_CANCELLATION_SERVICE_TOKEN)
    private readonly orderCancellation: IOrderCancellationService,
    // #3542 - the order beside the channel's own record of it, detail read only.
    @Inject(ORDER_EDIT_SERVICE_TOKEN)
    private readonly orderEdit: IOrderEditService,
    // #3961 - "Check again" / "Keep as is" for a line the source changed after routing.
    @Inject(ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN)
    private readonly sourceAmendmentEffects: IOrderSourceAmendmentEffectsService,
    @Inject(FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN)
    private readonly parcelClosureNotifier: IFulfillmentParcelClosureNotifier,
    // #3963 - Retry and Mark as handled for a payment that did not reach a shop.
    @Inject(PAYMENT_WRITEBACK_SERVICE_TOKEN)
    private readonly paymentWriteback: IPaymentWritebackService,
    // #4130 - the refund-derived order state, read from the refund records.
    @Inject(ORDER_REFUND_SERVICE_TOKEN)
    private readonly orderRefunds: IOrderRefundService,
    // #3597 - what a held order's blocklist hits matched, detail read only.
    @Inject(BUYER_BLOCKLIST_SERVICE_TOKEN)
    private readonly buyerBlocklist: IBuyerBlocklistService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List order records',
    description:
      'Returns a paginated list of order records. Supports filtering by sourceConnectionId, ' +
      'syncStatus, customerId, and date range. ' +
      'Set `?withTotal=false` to get the page WITHOUT its total: the `total` field is omitted ' +
      'entirely (never `0`) and the jsonb-containment count this list cannot serve from an index ' +
      'is skipped. Fetch the number separately from `GET /orders/count` (#2944).',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated order list',
    type: PaginatedOrdersResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async listOrders(
    @Query() query: ListOrdersQueryDto,
    @CurrentUser() user?: AuthenticatedUser
  ): Promise<PaginatedOrdersResponseDto> {
    // Only what this handler reads directly. Every FILTER now travels through
    // `toOrderRecordFilters`, so re-listing them here would be a third place
    // the DTO's field names appear and a third place they can drift.
    const { cancelled, phase, withTotal, limit = 20, offset = 0 } = query;

    assertCancelledPhaseAgree(cancelled, phase);

    const filters = await enrichCrossContextFilters(
      toOrderRecordFilters(query),
      { search: query.search, openReturn: query.openReturn, giftNotAdded: query.giftNotAdded },
      this.shipmentQuery,
      this.returnsService,
      this.logger,
      this.promotionLog
    );

    // `?withTotal=false` skips the COUNT entirely and the response OMITS
    // `total` rather than reporting 0 (#2944) - an absent total and a genuine
    // zero must stay distinguishable, or a client renders "0 orders" for a
    // number it simply did not ask for. This is the read #2843 measured: at a
    // million rows the count was 142 ms of a 149 ms request, because a paged
    // read stops after twenty matches and a count cannot stop at all. The
    // second stage is `GET /orders/count`.
    //
    // The two branches are kept apart rather than sharing a `total?: number`
    // local, so the response object literally does NOT CARRY the key when it
    // was not asked for. `JSON.stringify` would drop an `undefined` either
    // way, but "the key is absent" is a stronger and more testable property
    // than "the key holds undefined", and it is the one every one of these
    // four routes now has.
    let items: OrderRecord[];
    let total: number | undefined;
    let omitTotal = false;
    if (withTotal === false) {
      items = await this.orderRecordRepository.findManyRows(filters, { limit, offset });
      omitTotal = true;
    } else {
      const page = await this.orderRecordRepository.findMany(filters, { limit, offset });
      items = page.items;
      total = page.total;
    }

    // Batch the invoice projection for the whole page (#1713): one query, not an
    // N+1 of per-row `getLatestInvoiceForOrder`. Orders with no invoice are
    // absent from the map and simply carry no `invoice` sub-tree — the FE then
    // shows the "Issue invoice" action instead of a status pill.
    const invoices = await this.invoiceService.getLatestInvoicesForOrders(
      items.map((order) => order.internalOrderId)
    );
    const invoiceByOrderId = new Map(invoices.map((invoice) => [invoice.orderId, invoice]));

    // Batch the delivery-routing-resolution + rider projection for the whole
    // page (#1791/#1792): one `resolveBatch` per service (each collapsing to a
    // small, fixed number of reads — the rider's carrier-state read is
    // order-independent and happens once), not an N+1 of per-row calls. Only
    // orders that carry a source delivery method are queried; the rest simply
    // have no `deliveryResolution` / `deliveryRider` on their DTO.
    const deliveryByOrderId = await this.resolveDeliveryForOrders(items);

    // Batch the shortfall projection for the whole page (#2350), the same shape
    // and for the same reason as the invoice batch above: one read across the
    // page's order ids, never a per-row `listOpenForOrder`. #2349 put the field
    // on the DETAIL read only precisely to avoid an N+1 here — this adds the
    // batched list read beside that decision rather than moving the field.
    //
    // Best-effort, matching the detail read: a failed projection must not take
    // the whole order list down. An order absent from the map carries no
    // `reservationShortfalls`, which the FE reads as "nothing reported" and
    // never as a positive "this order is fine".
    const shortfallByOrderId = await this.loadReservationShortfallsForPage(
      items.map((order) => order.internalOrderId)
    );

    // Batch the sales-document projection for the whole page (#2516/#2517):
    // a fixed number of queries regardless of page size. Carrying it on the
    // list row is what lets the `/orders` cell state the routed document kind
    // and the persisted block reason without a second request per row - and
    // it is the SAME shape the detail endpoint serves, so the row and the
    // panel cannot disagree about one order. The one field it deliberately
    // leaves `null` is `matchedRule` (#3186 review): the "Why this kind?"
    // disclosure is detail-only, so no row carries a conditions array and no
    // page pays the extra rule read for a sentence it never renders.
    const salesDocumentByOrderId = await this.salesDocumentView.getForOrders(
      items.map((order) => order.internalOrderId)
    );

    // Batch the open-return badge for the whole page (#2998), the identical
    // shape and for the identical reason as the three batched reads above: one
    // query across the page's order ids, never a per-row lookup. A FAILED read
    // renders no badge and makes no "no returns" claim — never `{count: 0}` —
    // matching #2350's rule for the reservation-shortfall projection this
    // mirrors.
    const openReturnByOrderId = await this.loadOpenReturnsForPage(
      items.map((order) => order.internalOrderId)
    );

    // Batch the packing stage for the whole page (#3482) — same shape, same
    // reason: one read across the page's order ids, never a per-row lookup. A
    // FAILED read renders nothing and makes no "not routed" claim.
    const handledByOrderId = await this.loadHandledInOpenLinker(
      items.map((order) => order.internalOrderId)
    );

    // Batch the tag ids for the whole page (#3532) — same shape, same reason.
    const tagsByOrderId = await this.tagService.getForOrders(
      items.map((order) => order.internalOrderId)
    );

    // Batch the open-amendment fact for the whole page (#3540) - the derived
    // `amending` phase's one input that is not a column on the row. One query,
    // never per row; the SQL twin of the `?phase=` filter reads the same fact.
    const amendingOrderIds = await this.orderChanges.findOrderIdsWithOpenAmendment(
      items.map((order) => order.internalOrderId)
    );

    // Batch the refund summaries for the whole page (#4130): one grouped query,
    // never a per-row read. Derived on read so the poll that rewrites
    // `paymentStatus` cannot overwrite it.
    const refundSummaries = await this.loadRefundSummariesForPage(
      items.map((order) => order.internalOrderId)
    );

    // One shipment read for the page (#4662). `undefined` = it failed.
    const shipments = await this.loadOutboundShipments(
      items.map((order) => order.internalOrderId)
    );
    const now = new Date();

    return {
      items: items.map((order) => {
        const dto = this.toDto(order, amendingOrderIds.has(order.internalOrderId));
        this.applyRefundState(dto, order, refundSummaries);
        const invoice = invoiceByOrderId.get(order.internalOrderId);
        if (invoice) {
          dto.orderSnapshot = { ...dto.orderSnapshot, invoice: this.toInvoiceProjection(invoice) };
        }
        const delivery = deliveryByOrderId.get(order.internalOrderId);
        if (delivery) {
          dto.deliveryResolution = delivery.resolution;
          dto.deliveryRider = delivery.rider;
        }
        const shortfalls = shortfallByOrderId.get(order.internalOrderId);
        if (shortfalls && shortfalls.length > 0) {
          dto.reservationShortfalls = shortfalls;
        }
        const salesDocument = salesDocumentByOrderId.get(order.internalOrderId);
        if (salesDocument) {
          dto.salesDocument = toSalesDocumentViewDto(salesDocument);
        }
        const openReturn = openReturnByOrderId.get(order.internalOrderId);
        if (openReturn) {
          dto.openReturn = this.toOpenReturnDto(openReturn);
        }
        const handled = handledByOrderId.get(order.internalOrderId);
        if (handled) {
          dto.handledInOpenLinker = this.toHandledInOpenLinkerDto(handled);
        }
        dto.tagIds = tagsByOrderId.get(order.internalOrderId) ?? [];
        this.applyDisplayStatus(dto, order, { shipments, refundSummaries, now });
        this.redactForReader(dto, user);
        return dto;
      }),
      ...(omitTotal ? {} : { total }),
      limit,
      offset,
    };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('count')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Count order records matching the filters',
    description:
      'The total for the same filters `GET /orders` accepts, without a page. Paired with ' +
      '`GET /orders?withTotal=false` so the list renders its rows without waiting for a count ' +
      'that cannot stop early - #2843 measured that count at 142 ms of a 149 ms request against ' +
      'a million orders (#2944). Takes no limit/offset: the answer depends on the filters alone, ' +
      'which is what makes it cacheable per filter combination. `sort` and `dir` are accepted ' +
      "and ignored - a count cannot be ordered, but they travel inside this list's filter " +
      'object, so refusing them would 400 every client that reuses one query builder.',
  })
  @ApiResponse({ status: 200, description: 'Row count', type: PaginatedTotalResponseDto })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async countOrders(@Query() query: CountOrdersQueryDto): Promise<PaginatedTotalResponseDto> {
    assertCancelledPhaseAgree(query.cancelled, query.phase);

    // The SAME mapper the list uses. `OmitType` keeps the query surfaces from
    // drifting and `buildFilteredQuery` keeps the SQL from drifting; without
    // this, the DTO-to-filters step in between was a hand-copied second
    // mapping - the identical drift class, one layer up. The SAME enrichment
    // too (#3528/#2998), or the count could disagree with the page it is the
    // total for.
    const filters = await enrichCrossContextFilters(
      toOrderRecordFilters(query),
      { search: query.search, openReturn: query.openReturn, giftNotAdded: query.giftNotAdded },
      this.shipmentQuery,
      this.returnsService,
      this.logger,
      this.promotionLog
    );
    const total = await this.orderRecordRepository.countMany(filters);
    return { total };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('status-summary')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Order health summary counts',
    description:
      'Returns the count of order records per derived-health bucket (awaiting_mapping | needs_attention | synced | awaiting_dispatch) for the given source/customer/date scope. The buckets partition the set, so `total` equals their sum — backs the list-page status segments. An order OpenLinker handles itself (a live pack-bench work, #3482) counts as `synced` once it has shipped, and as `awaiting_dispatch` while it is still on the bench.',
  })
  @ApiResponse({
    status: 200,
    description: 'Per-health-bucket counts',
    type: OrderHealthSummaryResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async statusSummary(
    @Query() query: OrderHealthSummaryQueryDto
  ): Promise<OrderHealthSummaryResponseDto> {
    const { sourceConnectionId, salesSpaceId, customerId, createdFrom, createdTo, hidden } = query;
    // #4025 - the open-return count reads the same id list the ?openReturn=
    // filter resolves. A failure must not fail the whole summary the list page
    // renders above its rows, and must not report 0 either: the two counts
    // built on that list are OMITTED, which the client reads as "unknown".
    let openReturnOrderIds: string[] = [];
    let openReturnKnown = true;
    try {
      openReturnOrderIds = await this.returnsService.listOpenReturnOrderIds();
    } catch (error) {
      openReturnKnown = false;
      this.logger.error(
        'Failed to resolve open-return order ids for the health summary',
        (error as Error).stack
      );
    }
    // #3935 - the gift-not-added count reads the promotion application log;
    // a failed read omits the count (unknown), never reports 0.
    let giftNotAddedOrderIds: string[] = [];
    let giftNotAddedKnown = true;
    try {
      giftNotAddedOrderIds =
        await this.promotionLog.findOrderIdsNeedingAttention(GIFT_NOT_ADDED_ID_LIMIT);
    } catch (error) {
      giftNotAddedKnown = false;
      this.logger.error(
        'Failed to resolve gift-not-added order ids for the health summary',
        (error as Error).stack
      );
    }
    const scope = {
      sourceConnectionId,
      salesSpaceId,
      customerId,
      createdFrom: createdFrom ? new Date(createdFrom) : undefined,
      createdTo: createdTo ? new Date(createdTo) : undefined,
      hidden,
    };
    const [summary, byOrderStatus] = await Promise.all([
      this.orderRecordRepository.countByHealth({
        ...scope,
        giftNotAddedOrderIds,
        openReturnOrderIds,
      }),
      this.orderRecordRepository.countByDisplayStatus(scope),
    ]);
    const { openReturn, attention, giftNotAdded, ...rest } = summary;
    const { toHandle, ...attentionKnown } = attention;
    // The wire carries an ISO string; the domain summary carries a Date (#2254).
    return {
      ...rest,
      byOrderStatus,
      ...(openReturnKnown ? { openReturn } : {}),
      ...(giftNotAddedKnown ? { giftNotAdded } : {}),
      attention: openReturnKnown ? { ...attentionKnown, toHandle } : attentionKnown,
      salesDocumentBlockedOldestAt: summary.salesDocumentBlockedOldestAt?.toISOString() ?? null,
      waitingInOpenLinkerOldestAt: summary.waitingInOpenLinkerOldestAt?.toISOString() ?? null,
    };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('sla-summary')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Order ship-by SLA summary counts',
    description:
      'Returns the count of order records per ship-by SLA bucket (none | on_track | at_risk | overdue) for the given source/customer/date scope. The buckets partition the set, so `total` equals their sum — backs the list-page SLA KPI cells (#1108).',
  })
  @ApiResponse({
    status: 200,
    description: 'Per-SLA-bucket counts',
    type: OrderSlaSummaryResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async slaSummary(@Query() query: OrderSlaSummaryQueryDto): Promise<OrderSlaSummaryResponseDto> {
    const { sourceConnectionId, salesSpaceId, customerId, createdFrom, createdTo, cancelled, hidden } = query;
    return this.orderRecordRepository.countBySla({
      sourceConnectionId,
      salesSpaceId,
      customerId,
      createdFrom: createdFrom ? new Date(createdFrom) : undefined,
      createdTo: createdTo ? new Date(createdTo) : undefined,
      cancelled,
      hidden,
    });
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('pipeline-summary')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Order pipeline counts for a window (Start page)',
    description:
      'Counts of orders placed in `[from, to)` at each step from arrival to delivery - new, to pack, packed, shipped, delivered, failed - plus `dueToday`, the unshipped orders whose ship-by deadline falls inside the window (#4552). One aggregate read. Both bounds are optional and default to the current UTC day; send the operator\'s local day for a local "today". The steps are mutually exclusive but are not a partition - see each field.',
  })
  @ApiResponse({
    status: 200,
    description: 'Per-step counts',
    type: OrderPipelineSummaryResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: '`to` is not after `from`, or the window is wider than 7 days',
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async pipelineSummary(
    @Query() query: OrderPipelineSummaryQueryDto
  ): Promise<OrderPipelineSummaryResponseDto> {
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from && to && to.getTime() <= from.getTime()) {
      throw codedHttpError(HttpStatus.BAD_REQUEST, 'ORDER_PIPELINE_RANGE_INVALID', 'to must be after from');
    }
    // The steps query runs an EXISTS subquery per matched order, so the window
    // is capped; a single bound already resolves to one day in the service.
    if (from && to && to.getTime() - from.getTime() > MAX_PIPELINE_SUMMARY_RANGE_MS) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'ORDER_PIPELINE_RANGE_TOO_WIDE',
        `Range too wide: the pipeline summary covers at most ${MAX_PIPELINE_SUMMARY_RANGE_DAYS} days`,
        { maxDays: MAX_PIPELINE_SUMMARY_RANGE_DAYS }
      );
    }
    return this.orderRecordService.getOrderPipelineSummary({ from, to });
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('lifecycle-summary')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Order lifecycle-phase summary counts',
    description:
      'Returns the count of order records per derived lifecycle phase (cancelled | vendor_authoritative | delivered | in_transit | fulfillment_failed | held | amending | blocked | ready) for the given source/customer/date scope (#2309, ADR-059). Every bucket tests the same expression the `?phase=` filter tests, so `total` equals their sum and each count matches the rows that filter returns. A SECOND ORTHOGONAL PARTITION beside GET /orders/status-summary, never a sixth health bucket. Three buckets are structurally 0 until Waves 2 and 4 persist the facts they read.',
  })
  @ApiResponse({
    status: 200,
    description: 'Per-lifecycle-phase counts',
    type: OrderLifecyclePhaseSummaryResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async lifecycleSummary(
    @Query() query: OrderHealthSummaryQueryDto
  ): Promise<OrderLifecyclePhaseSummaryResponseDto> {
    const { sourceConnectionId, salesSpaceId, customerId, createdFrom, createdTo, hidden } = query;
    // Deliberately no `cancelled` scope: cancellation is this partition's TOP
    // arm, so scoping by it would re-scope the axis the partition expresses.
    return this.orderRecordRepository.countByLifecyclePhase({
      sourceConnectionId,
      salesSpaceId,
      customerId,
      createdFrom: createdFrom ? new Date(createdFrom) : undefined,
      createdTo: createdTo ? new Date(createdTo) : undefined,
      hidden,
    });
  }

  @Roles('admin', 'operator', 'viewer')
  @Get(':internalOrderId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get order record by internal order ID' })
  @ApiResponse({ status: 200, description: 'Order record detail', type: OrderRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async getOrder(
    @Param('internalOrderId') internalOrderId: string,
    @CurrentUser() user?: AuthenticatedUser
  ): Promise<OrderRecordResponseDto> {
    const order = await this.orderRecordRepository.findById(internalOrderId);
    if (!order) {
      throw orderNotFound(internalOrderId);
    }
    const dto = this.toDto(order, await this.hasOpenAmendment(internalOrderId));
    // Buyer tax id (#3180). DETAIL READ ONLY — off the shared `toDto`, so the
    // paged list never carries it. Unlike `activeHold` below this costs no extra
    // query (the column is already loaded); it is scoped for DATA MINIMISATION.
    // It is the first buyer-identifying value on this DTO — `customerId` is an
    // internal id — it is PII-gated at persistence exactly like `customerEmail`
    // (#2599: for a sole trader the tax id identifies a natural person), and no
    // list surface reads it. `GET /orders` is the hottest order read in the
    // product; a value with no consumer does not belong on every row of it.
    //
    // The entity getter is the only intended read of the raw column, decoding it
    // through `decodeBuyerTaxIdColumn` so this DTO never has to remember that
    // `''` means "asserted none" rather than absence.
    dto.buyerTaxId = order.buyerTaxIdState;
    // Buyer note (#3538) - DETAIL READ ONLY, for the same data-minimisation
    // reason as `buyerTaxId` above: free text that may carry a phone number or a
    // parcel locker, with no list consumer. `undefined` (key absent) = unknown or
    // not stored; `null` = the source asserted none; a string = the note.
    // `hasBuyerNote` and the read marker are the only note facts the list needs.
    dto.buyerNote = order.buyerNoteState;
    // Shipping notice (#4385) - DETAIL ONLY. The platform error text is for admins:
    // an absent user (never the case behind the guard) reads as not-admin.
    dto.shippingNotice = toShippingNoticeDtos(
      order.shippingNotice,
      order.sourceConnectionId,
      user?.role === 'admin'
    );
    dto.buyerNoteReadAt = order.buyerNoteReadAt ? order.buyerNoteReadAt.toISOString() : null;
    dto.buyerNoteReadByUserId = order.buyerNoteReadByUserId;
    dto.buyerNoteChangedAt = order.buyerNoteChangedAt
      ? order.buyerNoteChangedAt.toISOString()
      : null;
    // B-10: the acknowledgements are a supplementary read from another context;
    // a failure there must not turn the whole order detail into a 500. `null`
    // means "could not load", distinct from `[]` (loaded, none acknowledged).
    try {
      dto.buyerNoteAcknowledgements = (
        await this.fulfillmentWork.listBuyerNoteAcknowledgements(order.internalOrderId)
      ).map((ack) => ({
        workId: ack.workId,
        acknowledgedAt: ack.acknowledgedAt.toISOString(),
        acknowledgedByUserId: ack.acknowledgedByUserId,
      }));
    } catch (error) {
      this.logger.warn(
        `Could not load buyer note acknowledgements for order ${order.internalOrderId}: ${(error as Error).message}`
      );
      dto.buyerNoteAcknowledgements = null;
    }
    // #3542: the order beside the channel's own record of it. DETAIL ONLY - it
    // reads the change history. An unedited order costs no query at all.
    dto.edits = await this.orderEdit.getEditsView(order);
    // Invoice projection (#1224): the FE invoice panel reads a neutral `invoice`
    // sub-tree off the snapshot. The list endpoint now shares the same projection
    // via a batch read (`getLatestInvoicesForOrders`, one query per page — #1713);
    // this detail read joins the single record for one order.
    const invoiceRecord = await this.invoiceService.getLatestInvoiceForOrder(order.internalOrderId);
    if (invoiceRecord) {
      dto.orderSnapshot = {
        ...dto.orderSnapshot,
        invoice: this.toInvoiceProjection(invoiceRecord),
      };
    }
    // Delivery-routing-resolution + rider projection (#1791/#1792): a
    // single-order counterpart to the list read's batched resolution below.
    // Absent when the order carries no source delivery method — resolving would
    // just echo the omp_fulfilled default with no delivery method to route.
    if (order.sourceDeliveryMethodId) {
      const resolution = await this.fulfillmentRouting.resolve({
        sourceConnectionId: order.sourceConnectionId,
        sourceDeliveryMethodId: order.sourceDeliveryMethodId,
        deliveryKind: order.deliveryKind,
      });
      dto.deliveryResolution = this.toDeliveryResolutionDto(resolution);
      dto.deliveryRider = this.toDeliveryRiderDto(
        await this.deliveryRider.resolve(this.toRiderInput(order, resolution))
      );
    }
    // Still-open reservation shortfalls (#2349). DETAIL read only — putting it
    // on the shared `toDto` would cost one lookup per row on every page of
    // `/orders`. Best-effort: a shortfall projection failing must not take the
    // whole order detail down with it, and the episodes are re-readable.
    dto.reservationShortfalls = await this.loadReservationShortfalls(order.internalOrderId);
    const refundSummaries = await this.loadRefundSummariesForPage([order.internalOrderId]);
    this.applyRefundState(dto, order, refundSummaries);
    // Hold projection (#2341). DETAIL ONLY — one query per order, which on the
    // paged list would be N. `activeHold` is derived from the same read rather
    // than a second `getOpenHold` call, so the two answers cannot disagree.
    //
    // Consequence worth knowing: this widens the blast radius of
    // `OrderHoldVocabularyError`. One `order_holds` row carrying a reason
    // outside the closed union now fails the WHOLE order-detail read, not just a
    // hold surface. Reaching that needs direct SQL — both the request DTO and
    // the service validate against the union — so failing loudly is the right
    // trade, but it is a new consequence rather than a pre-existing one.
    dto.bundleLines = await this.loadBundleLines(order);
    const multipackHolds = await this.loadMultipackHolds(order);
    if (multipackHolds.length > 0) {
      dto.multipackHolds = multipackHolds;
      // First line, kept for readers of the single-line shape.
      dto.multipackHold = multipackHolds[0];
    }
    const holds = await this.holdService.listHolds(order.internalOrderId);
    const blocklistEntries = await this.loadBlocklistEntries(order, holds);
    dto.holdHistory = holds.map((hold) => this.toHoldDto(hold, blocklistEntries));
    dto.activeHold = dto.holdHistory.find((hold) => hold.releasedAt === null) ?? null;
    // Same projection the list carries (#2517) - one shape, so the panel never
    // interprets a field differently from the row it was opened from. This read
    // additionally resolves `matchedRule`, which the list path leaves `null`
    // (#3186 review) because only this panel renders it.
    const salesDocument = await this.salesDocumentView.getForOrder(order.internalOrderId);
    if (salesDocument) {
      dto.salesDocument = toSalesDocumentViewDto(salesDocument);
    }
    // Open-return badge (#2998) — the same projection the list carries, one
    // query for this one order. The dedicated returns panel (#2640/#2646)
    // remains the detailed answer; this is the header-badge parity the list
    // row and the detail header share.
    const openReturn = (await this.loadOpenReturnsForPage([order.internalOrderId])).get(
      order.internalOrderId
    );
    if (openReturn) {
      dto.openReturn = this.toOpenReturnDto(openReturn);
    }
    // Packing stage (#3482) — the same projection the list carries, one read for
    // this one order, so the row and the detail header cannot disagree.
    const handled = (await this.loadHandledInOpenLinker([order.internalOrderId])).get(
      order.internalOrderId
    );
    if (handled) {
      dto.handledInOpenLinker = this.toHandledInOpenLinkerDto(handled);
    }
    dto.tagIds = await this.tagService.listForOrder(order.internalOrderId);
    this.applyDisplayStatus(dto, order, {
      shipments: await this.loadOutboundShipments([order.internalOrderId]),
      refundSummaries,
      now: new Date(),
    });
    this.redactForReader(dto, user);
    return dto;
  }

  @Roles('admin', 'operator', 'viewer')
  @Get(':internalOrderId/sales-document')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get the order's sales-document projection",
    description:
      'The ONE per-order sales-document read (ADR-065): the resolved document kind, the state on the ' +
      'axis belonging to that kind (both invoice axes, or the single fiscal one), the persisted block ' +
      'and unresolved reasons VERBATIM, and any record held on another connection. Read-only - it ' +
      'issues, registers, routes and configures nothing. The same shape is carried on every row of ' +
      'GET /orders, so the detail panel needs this endpoint only when it is opened directly - with ' +
      'one exception: `matchedRule` is resolved HERE only and is always `null` on the list, so a ' +
      "client must read this endpoint before concluding no rule decided an order's kind.",
  })
  @ApiResponse({
    status: 200,
    description: 'Sales-document projection',
    type: SalesDocumentViewResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async getOrderSalesDocument(
    @Param('internalOrderId') internalOrderId: string
  ): Promise<SalesDocumentViewResponseDto> {
    const view = await this.salesDocumentView.getForOrder(internalOrderId);
    if (view === null) {
      throw orderNotFound(internalOrderId);
    }
    return toSalesDocumentViewDto(view);
  }

  // #3365 review: NOT `viewer`, unlike its sales-document neighbour above.
  //
  // That one reads OpenLinker's own persisted projection. This one resolves the
  // source adapter and issues a live GET against the marketplace on every call.
  // The call is paced - the Allegro client goes through the shared per-connection
  // limiter - so it is not unbounded, but a viewer refreshing a detail page still
  // CONSUMES the operator's own budget, and what queues behind it is the order
  // sync. A role defined as look-but-do-not-touch should not be able to starve
  // the ingestion of the orders it is looking at.
  @Roles('admin', 'operator')
  @Get(':internalOrderId/source-fulfillment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ask the SOURCE marketplace what it says about this order',
    description:
      'What the marketplace itself reports, as opposed to what OpenLinker recorded (#3365). ' +
      'OpenLinker relays a dispatch mark and, where it has one, a waybill INTO the marketplace ' +
      'through a relay that reads nothing back (ADR-027), so this is the only way to confirm the ' +
      'write landed. Read-only: it resolves the source adapter and issues one GET, writes nothing, ' +
      'and never changes the order. An unreachable source, a source with no readback, and an order ' +
      'carrying no external id are three DIFFERENT states on the response, never a 5xx.',
  })
  @ApiResponse({
    status: 200,
    description: "The source's answer",
    type: SourceFulfillmentResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async getSourceFulfillment(
    @Param('internalOrderId') internalOrderId: string
  ): Promise<SourceFulfillmentResponseDto> {
    try {
      return toSourceFulfillmentDto(await this.sourceFulfillment.read(internalOrderId));
    } catch (error) {
      if (error instanceof OrderRecordNotFoundException) {
        throw orderNotFound(internalOrderId);
      }
      throw error;
    }
  }

  @Roles('admin', 'operator')
  @Post('payment-writeback/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a late payment to the shops again',
    description:
      'For each order, re-opens every shop whose payment write failed for good or is still ' +
      'retrying, and queues a fresh write (#3963). Shops that were never meant to get one ' +
      '(cash on delivery, cancelled, refunded, left to the operator) are left alone.',
  })
  @ApiResponse({ status: 202, type: PaymentWritebackRetryResponseDto })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async retryPaymentWriteback(
    @Body() body: PaymentWritebackActionRequestDto
  ): Promise<PaymentWritebackRetryResponseDto> {
    return { enqueued: await this.paymentWriteback.retry(body.internalOrderIds) };
  }

  @Roles('admin', 'operator')
  @Post('payment-writeback/handled')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a payment that did not reach a shop as handled',
    description:
      'The operator updated the payment in the shop by hand (#3963). Removes the orders from the ' +
      '"payment not sent to shop" filter; nothing is written to any shop.',
  })
  @ApiResponse({ status: 200, type: PaymentWritebackHandledResponseDto })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async markPaymentWritebackHandled(
    @Body() body: PaymentWritebackActionRequestDto
  ): Promise<PaymentWritebackHandledResponseDto> {
    return { updated: await this.paymentWriteback.markHandled(body.internalOrderIds) };
  }

  @Roles('admin', 'operator')
  @Post(':internalOrderId/destinations/:connectionId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Retry a failed destination sync for an order',
    description:
      'Re-enqueues the source-side `marketplace.order.sync` job with a fresh idempotency key. Only destinations whose current status is `failed` or `skipped_unmapped` (re-check after publishing the products, #4455) can be retried - `pending` / `syncing` / `synced` / `skipped_cancelled` rows are rejected with 409. The destination row is flipped to `pending` immediately so the operator sees the retry queued.',
  })
  @ApiResponse({
    status: 202,
    description: 'Retry accepted; new sync job enqueued',
    type: RetryOrderDestinationResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Order or destination row not found' })
  @ApiResponse({
    status: 409,
    description:
      'Destination is not in a retryable state, or the order is handled by OMS routing (ORDER_HANDLED_BY_ROUTING)',
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async retryDestination(
    @Param('internalOrderId') internalOrderId: string,
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<RetryOrderDestinationResponseDto> {
    try {
      const result = await this.destinationRetryService.retry({
        internalOrderId,
        destinationConnectionId: connectionId,
      });
      return {
        internalOrderId,
        destinationConnectionId: connectionId,
        jobId: result.jobId,
        jobType: result.jobType,
      };
    } catch (error) {
      if (error instanceof OrderRecordNotFoundException) {
        throw orderNotFound(error.internalOrderId, error.message);
      }
      if (error instanceof OrderDestinationNotFoundException) {
        throw codedHttpError(HttpStatus.NOT_FOUND, 'ORDER_DESTINATION_NOT_FOUND', error.message, {
          orderId: error.internalOrderId,
          connectionId: error.destinationConnectionId,
        });
      }
      if (error instanceof OrderDestinationNotRetryableException) {
        throw codedHttpError(
          HttpStatus.CONFLICT,
          'ORDER_DESTINATION_NOT_RETRYABLE',
          error.message,
          {
            orderId: error.internalOrderId,
            connectionId: error.destinationConnectionId,
            status: error.currentStatus,
          }
        );
      }
      if (error instanceof OrderDestinationHandledByRoutingException) {
        throw codedHttpError(HttpStatus.CONFLICT, 'ORDER_HANDLED_BY_ROUTING', error.message, {
          orderId: error.internalOrderId,
          connectionId: error.destinationConnectionId,
        });
      }
      if (error instanceof MissingSourceExternalIdException) {
        throw new InternalServerErrorException(
          codedErrorBody(
            HttpStatus.INTERNAL_SERVER_ERROR,
            'ORDER_SOURCE_ID_MISSING',
            error.message,
            {
              orderId: error.internalOrderId,
              connectionId: error.sourceConnectionId,
            }
          )
        );
      }
      throw error;
    }
  }

  @Roles('admin', 'operator')
  @Post(':internalOrderId/retry-routing')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Retry routing for an order OpenLinker is holding (#3558)',
    description:
      'Enqueues a fresh `fulfillment.work.route` for an order held as `routing-refused` or ' +
      '`routing-failed`. The job re-reads the stored snapshot and routes it through the same ' +
      'exactly-once commit as the automatic re-route, so it never creates a second live decision; ' +
      'the outcome lands on the order (the "Waiting: ..." badge clears, or its detail changes). ' +
      'A missing shipping address and the self-resolving guards are not retryable here: they ' +
      'resolve on a re-ingestion or on their own.',
  })
  @ApiResponse({
    status: 202,
    description: 'Retry accepted; route job enqueued',
    type: RetryOrderRoutingResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 409,
    description:
      'Not retryable, with `error` naming why: ROUTING_RETRY_NOT_HELD - the order is not held; ' +
      'ROUTING_RETRY_NOT_RETRYABLE - it is held for a reason a retry cannot change; ' +
      'ROUTING_RETRY_NO_ROUTER - no single router is selected, or none is wired for the selected connection',
  })
  @ApiResponse({ status: 503, description: 'The job could not be enqueued' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async retryRouting(
    @Param('internalOrderId') internalOrderId: string
  ): Promise<RetryOrderRoutingResponseDto> {
    const result = await this.routingRetry.retryRouting(internalOrderId);
    switch (result.status) {
      case 'enqueued':
        return { internalOrderId, jobId: result.jobId };
      case 'order-not-found':
        throw orderNotFound(internalOrderId);
      case 'refused':
        // A machine-readable CODE: the three states have different remedies, and
        // a status code alone cannot tell an operator which one.
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          error: ROUTING_RETRY_REFUSAL_ERROR_CODES[result.reason],
          message: `Routing cannot be retried for order ${internalOrderId}`,
        });
      case 'enqueue-failed':
        throw codedHttpError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'ROUTING_RETRY_NOT_QUEUED',
          'Could not queue the routing retry',
          { orderId: internalOrderId }
        );
    }
  }

  @Roles('admin', 'operator')
  @Post(':internalOrderId/send-to-packing')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send an already-ingested order to packing (#4463)',
    description:
      'Re-runs the SAME fulfilment routing path order ingestion runs - the skip rules, router ' +
      'selection and the exactly-once routing commit - for an order that never reached the pack ' +
      'bench, typically one that arrived before packing in OpenLinker was turned on. Never mirrors ' +
      'the order to destinations. Idempotent: an order that already has work answers ' +
      '`already-routed`. Every modelled outcome is a 200 carrying `outcome` and, where relevant, ' +
      '`reason`; only an unknown order is an error.',
  })
  @ApiResponse({ status: 200, type: SendOrderToPackingResultDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async sendToPacking(
    @Param('internalOrderId') internalOrderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SendOrderToPackingRequestDto = {}
  ): Promise<SendOrderToPackingResultDto> {
    const result = await this.sendToPackingService.send(internalOrderId, {
      takeOverFromShop: body?.takeOverFromShop === true,
      actorUserId: user.id,
    });
    if (result.status === 'order-not-found') throw orderNotFound(internalOrderId);
    return toSendOrderToPackingResultDto(internalOrderId, result);
  }

  @Roles('admin', 'operator')
  @Post(':internalOrderId/buyer-note/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark an order’s buyer note read',
    description:
      'Records that an operator has read the buyer’s checkout note (#3538): stamps the instant (server-side) and the acting user. ' +
      'Idempotent and fill-once - a repeat call returns the EXISTING marker rather than re-stamping, so the first reader is never overwritten. ' +
      'It is a display fact: it gates nothing and does not change the note. This is the order-level marker; the per-parcel acknowledgement at the pack bench is separate.',
  })
  @ApiResponse({
    status: 200,
    description: 'Order with the read marker set',
    type: OrderRecordResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 409,
    description: 'NO_BUYER_NOTE - the order carries no buyer note to read',
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async markBuyerNoteRead(
    @Param('internalOrderId') internalOrderId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<OrderRecordResponseDto> {
    try {
      const record = await this.orderRecordService.markBuyerNoteRead(internalOrderId, user.id);
      const dto = this.toDto(record);
      // B-9: the endpoint's contract is to return the marker it just set (or the
      // existing one on a replay); `toDto` is the list projection and omits it.
      dto.buyerNoteReadAt = record.buyerNoteReadAt ? record.buyerNoteReadAt.toISOString() : null;
      dto.buyerNoteReadByUserId = record.buyerNoteReadByUserId;
      return dto;
    } catch (error) {
      if (error instanceof OrderRecordNotFoundException) {
        throw orderNotFound(error.internalOrderId, error.message);
      }
      if (error instanceof NoBuyerNoteException) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          error: 'NO_BUYER_NOTE',
          message: error.message,
        });
      }
      throw error;
    }
  }

  @Roles('admin', 'operator')
  @Patch(':internalOrderId/gift')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark or unmark an order as a present',
    description:
      'Sets `isGiftOrder` (#4368). The pack bench then shows a gift chip and offers a packing slip ' +
      'without prices instead of the invoice. Idempotent: setting the current value succeeds. ' +
      'A source adapter may also assert it at ingestion, but never clears it.',
  })
  @ApiResponse({ status: 200, description: 'The order with the flag set', type: OrderRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async setGiftOrder(
    @Param('internalOrderId') internalOrderId: string,
    @Body() body: SetGiftOrderDto
  ): Promise<OrderRecordResponseDto> {
    try {
      const record = await this.orderRecordService.setGiftOrder(internalOrderId, body.isGiftOrder);
      return this.toDto(record);
    } catch (error) {
      if (error instanceof OrderRecordNotFoundException) {
        throw orderNotFound(error.internalOrderId, error.message);
      }
      throw error;
    }
  }

  @Roles('admin', 'operator')
  @Post(':internalOrderId/source-change/recheck')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Compare a changed order with its packing work again',
    description:
      'For an order whose source changed a line after it went to packing (#3961). Runs the same ' +
      'comparison ingestion runs: if nothing in the box blocks it any more (for example the packer ' +
      'undid a scan), the packing work, the reservation and the stock move to the new quantities and ' +
      'the hold is released; otherwise the box stays on hold and `cause` says why. Idempotent.',
  })
  @ApiResponse({ status: 200, type: SourceChangeResultResponseDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async recheckSourceChange(
    @Param('internalOrderId') internalOrderId: string
  ): Promise<SourceChangeResultResponseDto> {
    await this.requireOrder(internalOrderId);
    const result = await this.sourceAmendmentEffects.reconcile({ internalOrderId });
    // A box the applied change left exactly full was closed and recorded as
    // shipped by core; tell the order's channel now, not at the next sweep.
    for (const closed of result.closedParcels) {
      await this.parcelClosureNotifier.relayRecordedClose(closed.workId);
    }
    return toSourceChangeResult(result);
  }

  @Roles('admin', 'operator')
  @Post(':internalOrderId/source-change/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Keep the packing work although the source changed the order',
    description:
      'For an order whose source changed a line after it went to packing (#3961): ship the box as ' +
      'packed, or mark a change that arrived after shipping as handled. Records the decision against ' +
      'the exact change, releases the hold and clears the attention entry. A later, different change ' +
      'from the source is raised again. The acting user is taken from the session.',
  })
  @ApiResponse({ status: 200, type: SourceChangeResultResponseDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async acceptSourceChange(
    @Param('internalOrderId') internalOrderId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<SourceChangeResultResponseDto> {
    await this.requireOrder(internalOrderId);
    return toSourceChangeResult(
      await this.sourceAmendmentEffects.accept({ internalOrderId, actorUserId: user.id })
    );
  }

  private async requireOrder(internalOrderId: string): Promise<void> {
    if ((await this.orderRecordService.getOrderRecord(internalOrderId)) === null) {
      throw orderNotFound(internalOrderId, `Order ${internalOrderId} not found`);
    }
  }

  @Roles('admin', 'operator')
  @Post(':internalOrderId/packed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark an order packed',
    description:
      'Records the plain operator fact that this order is packed, stamping the instant (server-side) and the acting user. ' +
      'It is a fact, not a state: recordStatus, fulfillmentState, slaState and the order-health buckets are untouched, and nothing is gated on it. ' +
      'Idempotent — a repeat call returns the EXISTING stamp and actor rather than re-stamping, which is why it answers 200 and not 201. ' +
      'Callable by a WMS or any other system, not just the UI: this is the same endpoint a person uses, so a warehouse system that does its own picking and packing can assert the fact here. ' +
      'Authenticate as a service-account USER — an ordinary user with the `operator` role (or `admin`) — using the usual JWT login; there is no separate machine principal, ' +
      'so the token inherits that user’s role and `packedByUserId` records that account. ' +
      'Packing is independent of fulfilment routing: it applies identically to every order, including one the destination shop ships itself (`omp_fulfilled`, the default).',
  })
  @ApiResponse({ status: 200, description: 'Order is packed', type: OrderRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async markPacked(
    @Param('internalOrderId') internalOrderId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<OrderRecordResponseDto> {
    try {
      const packed = await this.orderRecordService.markPacked(internalOrderId, user.id);
      return this.toDto(packed, await this.hasOpenAmendment(internalOrderId));
    } catch (error) {
      if (error instanceof OrderRecordNotFoundException) {
        throw orderNotFound(error.internalOrderId, error.message);
      }
      throw error;
    }
  }

  @Roles('admin', 'operator')
  @Delete(':internalOrderId/packed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Clear an order’s packed mark',
    description:
      'Clears both packed fields together. Clearing an order that is not packed is a no-op that returns the record unchanged. ' +
      'Like marking packed, it is callable by a WMS authenticating as a service-account user with the `operator` or `admin` role.',
  })
  @ApiResponse({ status: 200, description: 'Order is not packed', type: OrderRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async clearPacked(
    @Param('internalOrderId') internalOrderId: string
  ): Promise<OrderRecordResponseDto> {
    try {
      const cleared = await this.orderRecordService.clearPacked(internalOrderId);
      return this.toDto(cleared, await this.hasOpenAmendment(internalOrderId));
    } catch (error) {
      if (error instanceof OrderRecordNotFoundException) {
        throw orderNotFound(error.internalOrderId, error.message);
      }
      throw error;
    }
  }

  /**
   * The list page's batched shortfall projection.
   *
   * Returns an EMPTY map on failure, never throws: one supplementary panel must
   * not take a page of orders down with it. That is why the FE must never
   * render an absent entry as "no shortfalls" — absence and failure look the
   * same here by design, so only the presence of an episode is a claim.
   */
  /**
   * Open-return summary for a page of order ids (#2998) — the Status-group
   * badge. ONE query for the whole page, never a per-row lookup; a FAILED read
   * returns an empty map rather than throwing, so a returns-context hiccup
   * degrades to "no badge rendered" rather than taking `/orders` down.
   */
  private async loadOpenReturnsForPage(
    internalOrderIds: string[]
  ): Promise<Map<string, OpenReturnOrderSummary>> {
    if (internalOrderIds.length === 0) {
      return new Map();
    }
    try {
      return await this.returnsService.getOpenReturnSummariesForOrders(internalOrderIds);
    } catch (error) {
      this.logger.error(
        `Failed to project open returns for a page of ${String(internalOrderIds.length)} order(s)`,
        (error as Error).stack
      );
      return new Map();
    }
  }

  /**
   * Best-effort, like the other batched projections: a failed read renders no
   * refund state and makes no "not refunded" claim.
   */
  private async loadRefundSummariesForPage(
    internalOrderIds: string[]
  ): Promise<Awaited<ReturnType<IOrderRefundService['getRefundSummariesForOrders']>>> {
    if (internalOrderIds.length === 0) {
      return new Map();
    }
    try {
      return await this.orderRefunds.getRefundSummariesForOrders(internalOrderIds);
    } catch (error) {
      this.logger.error(
        `Failed to project refund state for a page of ${String(internalOrderIds.length)} order(s)`,
        (error as Error).stack
      );
      return new Map();
    }
  }

  private applyRefundState(
    dto: OrderRecordResponseDto,
    order: OrderRecord,
    summaries: Awaited<ReturnType<IOrderRefundService['getRefundSummariesForOrders']>>
  ): void {
    const view = deriveOrderRefundState(order, summaries.get(order.internalOrderId) ?? null);
    // `none` stays absent: no field means nothing was refunded or the read
    // failed, never a positive claim either way.
    if (view.state === 'none') {
      return;
    }
    dto.refundState = view;
  }

  /** `undefined` when the read failed: "no parcel" would invite a second label. */
  private async loadOutboundShipments(
    internalOrderIds: string[]
  ): Promise<Map<string, Shipment[]> | undefined> {
    try {
      return await this.shipmentQuery.getOutboundByOrderIds(internalOrderIds);
    } catch (error) {
      this.logger.error(
        `Failed to read the shipments of ${String(internalOrderIds.length)} order(s)`,
        (error as Error).stack
      );
      return undefined;
    }
  }

  /**
   * The operator-facing status and the parcel behind it (#4662). Runs after the
   * other projections: it reads the phase, the packing stage and the delivery
   * resolution they put on the DTO, so the status and those fields agree.
   */
  private applyDisplayStatus(
    dto: OrderRecordResponseDto,
    order: OrderRecord,
    read: {
      shipments: Map<string, Shipment[]> | undefined;
      refundSummaries: Awaited<ReturnType<IOrderRefundService['getRefundSummariesForOrders']>>;
      now: Date;
    }
  ): void {
    const context = readOrderParcelContext(
      order,
      read.refundSummaries.get(order.internalOrderId) ?? null
    );
    const shipments = read.shipments && (read.shipments.get(order.internalOrderId) ?? []);
    const parcel = shipments && readOrderParcel(shipments.map(toParcelFacts), context, read.now);

    dto.displayStatus = deriveOrderDisplayStatus(
      {
        ...context,
        recordStatus: order.recordStatus,
        copyFailed: order.syncStatus.some((s) => s.status === 'failed'),
        placedAt: order.placedAt,
        fulfillmentBlockReason: order.fulfillmentBlock?.reason ?? null,
        amending: dto.lifecyclePhase === 'amending',
        fulfillmentState: order.fulfillmentState,
        channelShips: dto.deliveryResolution?.processorKind === 'omp_fulfilled',
        packStage: order.packedAt ? 'packed' : (dto.handledInOpenLinker?.stage ?? null),
      },
      parcel,
      read.now
    );
    if (shipments === undefined) return;
    // The SQL twin is `STILL_TO_SHIP`: a bought label has not met the ship-by date.
    const hasLeft = shipments.some((s) => LEFT_STATUSES.has(s.status));
    const hasLabel = shipments.some((s) => s.status === 'generated' && s.supersededAt === null);
    if (order.fulfillmentState === 'dispatched' && !hasLeft && hasLabel) {
      dto.slaState = deriveSlaState(order.dispatchByAt, null, read.now);
    }
    const shipment = shipments.find((s) => s.id === parcel?.parcelId);
    dto.parcel = shipment
      ? {
          shipmentId: shipment.id,
          status: shipment.status,
          providerCode: shipment.providerCode,
          trackingNumber: shipment.trackingNumber,
          carrier: shipment.carrier,
          dispatchedAt: shipment.dispatchedAt?.toISOString() ?? null,
          deliverBy: context.deliverBy?.toISOString() ?? null,
          errorMessage: carrierRefusalText(shipment),
        }
      : null;
  }

  /**
   * Carrier text can quote the buyer's address and a sync error a destination's
   * internals, so each needs the write permission of whoever acts on it (#4662).
   * Enforced here, not only in the browser.
   */
  private redactForReader(dto: OrderRecordResponseDto, user: AuthenticatedUser | undefined): void {
    if (dto.parcel && !hasPermission(user, 'shipments:write')) dto.parcel.errorMessage = null;
    if (hasPermission(user, 'orders:write')) return;
    for (const entry of [...dto.syncStatus, ...dto.syncAttempts]) entry.error = null;
  }

  private async loadReservationShortfallsForPage(
    internalOrderIds: string[]
  ): Promise<Map<string, OrderReservationShortfallDto[]>> {
    if (internalOrderIds.length === 0) {
      return new Map();
    }
    try {
      const grouped = await this.reservationShortfalls.listOpenForOrders(internalOrderIds);
      return new Map(
        [...grouped.entries()].map(([orderId, episodes]) => [
          orderId,
          episodes.map((episode) => this.toReservationShortfallDto(episode)),
        ])
      );
    } catch (error) {
      this.logger.error(
        `Failed to project reservation shortfalls for a page of ${String(
          internalOrderIds.length
        )} order(s)`,
        (error as Error).stack
      );
      return new Map();
    }
  }

  private async loadReservationShortfalls(
    internalOrderId: string
  ): Promise<OrderReservationShortfallDto[]> {
    try {
      const episodes = await this.reservationShortfalls.listOpenForOrder(internalOrderId);
      return episodes.map((episode) => this.toReservationShortfallDto(episode));
    } catch (error) {
      this.logger.error(
        `Failed to project reservation shortfalls for order ${internalOrderId}`,
        (error as Error).stack
      );
      return [];
    }
  }

  private async loadHandledInOpenLinker(
    internalOrderIds: string[]
  ): Promise<ReadonlyMap<string, OrderWorkSummary>> {
    if (internalOrderIds.length === 0) {
      return new Map();
    }
    try {
      return await this.fulfillmentWork.summarizeWorkForOrders(internalOrderIds);
    } catch (error) {
      this.logger.error(
        `Failed to project the packing stage for a page of ${String(internalOrderIds.length)} order(s)`,
        (error as Error).stack
      );
      return new Map();
    }
  }

  private toHandledInOpenLinkerDto(summary: OrderWorkSummary): OrderHandledInOpenLinkerDto {
    return {
      stage: summary.stage,
      workCount: summary.workCount,
      assignment: summary.assignment,
      assignedToUserId: summary.assignedToUserId,
    };
  }

  private toOpenReturnDto(summary: OpenReturnOrderSummary): OrderOpenReturnDto {
    return { count: summary.openCount, stage: summary.latestStage };
  }

  private toReservationShortfallDto(
    episode: ReservationShortfallEpisode
  ): OrderReservationShortfallDto {
    return {
      episodeId: episode.id,
      inventoryItemId: episode.inventoryItemId,
      productVariantId: episode.productVariantId,
      sku: episode.sku,
      shortQuantity: episode.shortQuantity,
      positionShortfall: episode.positionShortfall,
      openedAt: episode.openedAt.toISOString(),
    };
  }

  @Roles('admin')
  @Post(':internalOrderId/holds')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Place a hold on an order',
    description:
      'Stops OpenLinker provisioning this order to its destination and dispatching it, until the ' +
      'hold is released. The reason is a closed vocabulary; the acting user is taken from the ' +
      'session, never the body. At most one hold is open per order — a second attempt answers 409.',
  })
  @ApiResponse({ status: 201, description: 'Hold placed', type: PlaceOrderHoldResponseDto })
  @ApiResponse({ status: 400, description: 'Unknown hold reason' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 409,
    description:
      'ORDER_ALREADY_ON_HOLD — the order already has an open hold; or ' +
      'ORDER_HOLD_CONTENDED — a concurrent placement took and released the slot, so retry',
  })
  async placeHold(
    @Param('internalOrderId') internalOrderId: string,
    @Body() dto: PlaceOrderHoldRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<PlaceOrderHoldResponseDto> {
    // Read-then-act against a concurrently-deleted order. `order_holds` carries
    // no FK by design (#2338), so a hold could in principle outlive its order.
    // NOT worth a lock: the window is tiny and the row is inert audit data.
    const order = await this.orderRecordRepository.findById(internalOrderId);
    if (!order) {
      throw orderNotFound(internalOrderId);
    }

    try {
      const { hold, dispatchInFlight } = await this.holdService.place({
        internalOrderId,
        reason: dto.reason,
        note: dto.note ?? null,
        placedBy: { kind: 'user', userId: user.id },
      });
      return { hold: this.toHoldDto(hold), dispatchInFlight };
    } catch (error) {
      if (error instanceof OrderHoldContendedError) {
        // A DIFFERENT 409 from the one below, and the distinction is the point:
        // the order is NOT held (a peer took and released the slot), so the
        // remedy is to try again rather than to look at an open hold. Before
        // this the repository re-threw the driver error and the operator got a
        // 500 carrying a duplicate-key message.
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          error: 'ORDER_HOLD_CONTENDED',
          message: error.message,
        });
      }
      if (error instanceof OrderAlreadyOnHoldError) {
        // A machine-readable code, because "already on hold" and "already
        // released" are both 409 and their remedies differ.
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          error: 'ORDER_ALREADY_ON_HOLD',
          message: error.message,
        });
      }
      throw error;
    }
  }

  @Roles('admin')
  @Post(':internalOrderId/holds/:holdId/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Release a hold on an order',
    description:
      'Ends the hold and re-enqueues the provisioning run it was suppressing. A note is required ' +
      'when releasing a hold that a service placed. The response reports what happened to that ' +
      're-enqueue rather than assuming it: marketplace.order.sync has no cron backstop for one ' +
      'order. On a failed enqueue every destination the hold was withholding is marked failed, so ' +
      'the order is visibly stranded and the existing per-destination retry recovers it.',
  })
  @ApiResponse({ status: 200, description: 'Hold released', type: ReleaseOrderHoldResponseDto })
  @ApiResponse({ status: 400, description: 'A note is required to release a service-placed hold' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Order not found, or no such hold on this order' })
  @ApiResponse({ status: 409, description: 'HOLD_ALREADY_RELEASED — the hold is already released' })
  async releaseHold(
    @Param('internalOrderId') internalOrderId: string,
    @Param('holdId') holdId: string,
    @Body() dto: ReleaseOrderHoldRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReleaseOrderHoldResponseDto> {
    // The ownership check PRECEDES the write. Releasing first and 404-ing after
    // would perform a side effect on the refusal path — the hold released while
    // the caller is told nothing happened. This pre-read only decides WHICH
    // refusal: a concurrent release in the window is caught below as 409.
    const holds = await this.holdService.listHolds(internalOrderId);
    if (!holds.some((hold) => hold.id === holdId)) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'ORDER_HOLD_NOT_FOUND',
        `Hold not found on order ${internalOrderId}: ${holdId}`,
        { orderId: internalOrderId, holdId }
      );
    }

    let released: OrderHold;
    try {
      const transition = await this.holdService.release({
        holdId,
        note: dto.note ?? null,
        releasedBy: { kind: 'user', userId: user.id },
      });
      released = transition.hold;
    } catch (error) {
      if (error instanceof OrderHoldNotFoundError) {
        throw codedHttpError(HttpStatus.NOT_FOUND, 'ORDER_HOLD_NOT_FOUND', error.message, {
          orderId: internalOrderId,
          holdId: error.holdId,
        });
      }
      if (error instanceof HoldAlreadyReleasedError) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          error: 'HOLD_ALREADY_RELEASED',
          message: error.message,
        });
      }
      if (error instanceof HoldReleaseNoteRequiredError) {
        // Fixable by resubmitting with a note — a request problem, not a
        // permission one.
        throw codedHttpError(HttpStatus.BAD_REQUEST, 'HOLD_RELEASE_NOTE_REQUIRED', error.message, {
          holdId: error.holdId,
          placedByService: error.placedByService,
        });
      }
      if (error instanceof HoldReleaseNotPermittedError) {
        // Unreachable from this route (the actor is always a user), but mapped
        // so a future service-actor route cannot fall through to a 500.
        throw codedHttpError(HttpStatus.FORBIDDEN, 'HOLD_RELEASE_NOT_PERMITTED', error.message, {
          holdId: error.holdId,
        });
      }
      throw error;
    }

    // The release is the fact; the enqueue is a consequence (#2341). The service
    // never throws for a modelled condition — this catch is a last-resort guard
    // for an UNMODELLED throw only, so a release that DID happen can never
    // answer 5xx and send the operator into a HoldAlreadyReleasedError retry.
    let resume: OrderProvisioningResumeResult;
    try {
      resume = await this.provisioningResume.resume(released.internalOrderId);
    } catch {
      resume = { status: 'failed', reason: 'enqueue-failed' };
    }

    return {
      hold: this.toHoldDto(released),
      provisioningResume: this.toProvisioningResumeDto(resume),
    };
  }

  @Roles('admin')
  @Post(':internalOrderId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Cancel an order at the operator's request",
    description:
      'An ADR-044 proposal: OpenLinker asks the SOURCE sales channel to cancel, and cancels locally only ' +
      'when the channel accepts (or has no cancel verb to refuse with). A channel that allows a cancel only ' +
      'after a refund is asked first, before anything changes. Outstanding shipping labels are ' +
      'voided first; a carrier that cannot void stops the cancel before the channel hears anything. ' +
      'On success the order is marked cancelled, stock is restored, open fulfilment work is cancelled and, ' +
      'for an invoiced order, a credit proposal is returned for POST /orders/:id/changes/:changeId/confirm. ' +
      'If the channel does not answer, the request stays open and the response is 202 `pending`. ' +
      'Only the closed reason code is sent to a channel; the note is kept on the audit record. ' +
      'The acting user is taken from the session, never the body.',
  })
  @ApiResponse({ status: 200, description: 'Order cancelled', type: CancelOrderResponseDto })
  @ApiResponse({
    status: 202,
    description: 'The sales channel has not answered; the cancel request stays open',
    type: CancelOrderResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Unknown reason, or a note is missing for `other`' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 409,
    description:
      'ORDER_ALREADY_CANCELLED | ORDER_ALREADY_SHIPPED | ORDER_HAS_FISCAL_RECEIPT | INVOICE_NOT_SETTLED | ' +
      'ORDER_CANCEL_IN_FLIGHT | ORDER_WORK_ACCEPTED_NEEDS_ACK | ORDER_CANCEL_CONTENDED | ' +
      'LABEL_NOT_VOIDABLE | CHANNEL_REFUSED_CANCEL | CHANNEL_CANNOT_CANCEL_PAID_ORDER | ' +
      'CHANNEL_REFUND_NOT_SETTLED | CHANNEL_CANCEL_CHECK_FAILED | CHANNEL_CONNECTION_NOT_READY ' +
      '(the last four carry `params.channel`; CHANNEL_CANCEL_CHECK_FAILED leaves it out when the connection cannot be read)',
  })
  async cancelOrder(
    @Param('internalOrderId') internalOrderId: string,
    @Body() dto: CancelOrderRequestDto,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response
  ): Promise<CancelOrderResponseDto> {
    // 404 first, before any state is read or written.
    const order = await this.orderRecordRepository.findById(internalOrderId);
    if (!order) {
      throw orderNotFound(internalOrderId);
    }

    try {
      const result = await this.orderCancellation.cancelOrder({
        internalOrderId,
        reason: dto.reason,
        note: dto.note?.trim() ? dto.note.trim() : null,
        acknowledgeAcceptedWork: dto.acknowledgeAcceptedWork === true,
        actorUserId: user.id,
      });
      if (result.status === 'pending') {
        response.status(HttpStatus.ACCEPTED);
      }
      return this.toCancelOrderDto(result);
    } catch (error) {
      throw this.toCancellationHttpException(error);
    }
  }

  @Roles('admin')
  @Post(':internalOrderId/changes/:changeId/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm a proposed order change',
    description:
      'Confirms a change the operator has reviewed. Three kinds are confirmable: the credit proposal a ' +
      'cancelled, invoiced order leaves behind (`order.cancel_correction`) and the correction of an issued ' +
      'invoice for a discount (`order.discount_correction`) - confirming issues the correcting invoice ' +
      '(an action that cannot be withdrawn once sent to a tax authority) under an idempotency key derived ' +
      'from the change id, and a provider failure leaves the proposal open so it can be retried - and the ' +
      'refund intent a discount on a paid order opens (`order.discount_refund`): confirming means the seller ' +
      'refunded the buyer on the channel and records the refund (OpenLinker executes none), refused above ' +
      "the order's refund ceiling unless the body sets `acknowledgeAboveCeiling`.",
  })
  @ApiResponse({
    status: 200,
    description: 'Change confirmed',
    type: ConfirmOrderChangeResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Order not found, or no such change on this order' })
  @ApiResponse({
    status: 409,
    description:
      'CHANGE_ALREADY_CONFIRMED | CHANGE_EXPIRED | CHANGE_NOT_OPEN | CHANGE_KIND_NOT_CONFIRMABLE | ' +
      'CORRECTION_IN_PROGRESS | CORRECTION_NEEDS_RECONCILIATION | CORRECTION_SUPERSEDED | ' +
      'refund_ceiling_exceeded (`code`, with ceiling / alreadyRefunded / requested / currency)',
  })
  @ApiResponse({ status: 422, description: 'The invoicing provider rejected the correction' })
  async confirmChange(
    @Param('internalOrderId') internalOrderId: string,
    @Param('changeId', ParseUUIDPipe) changeId: string,
    @Body() dto: ConfirmOrderChangeRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConfirmOrderChangeResponseDto> {
    try {
      const result: ConfirmOrderChangeResult = await this.orderCancellation.confirmChange({
        internalOrderId,
        changeId,
        actorUserId: user.id,
        acknowledgeAboveCeiling: dto?.acknowledgeAboveCeiling === true,
      });
      return result;
    } catch (error) {
      throw this.toCancellationHttpException(error);
    }
  }

  @Roles('admin', 'operator', 'viewer')
  @Get(':internalOrderId/changes')
  @ApiOperation({
    summary: "Read an order's operator changes",
    description:
      'Every `order.*` change proposal against the order, newest first: cancel requests and the credit ' +
      'proposals they leave behind. `return.*` changes are not listed here. Lets a reloaded page, or a ' +
      'second admin, find a pending cancel and the correction awaiting confirmation.',
  })
  @ApiResponse({ status: 200, type: [OrderChangeResponseDto] })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async listOrderChanges(
    @Param('internalOrderId') internalOrderId: string
  ): Promise<OrderChangeResponseDto[]> {
    const order = await this.orderRecordRepository.findById(internalOrderId);
    if (!order) {
      throw orderNotFound(internalOrderId);
    }
    const items = await this.orderChanges.listOperatorChangesByOrder(internalOrderId);
    return items.map(({ change, open }) => this.toOrderChangeDto(change, open));
  }

  @Roles('admin')
  @Post(':internalOrderId/test-fixtures/mark-pre-rollout-era')
  @HttpCode(HttpStatus.OK)
  // Kept out of the published OpenAPI document (#3127 review). The route is
  // inert on any production install — it refuses unconditionally under
  // NODE_ENV=production — so advertising a "MUST NEVER be called against real
  // order data" endpoint that always 403s there is disclosure with no reader
  // it could serve. The @ApiOperation below is retained deliberately: it is
  // the description a developer reads in source, and it comes back the moment
  // this line is removed for a local Swagger run.
  @ApiExcludeEndpoint()
  @ApiOperation({
    summary: 'TEST-FIXTURE-ONLY: stamp taxRateEra=pre-rollout on an order',
    description:
      'Exists ONLY to let a non-production install reach the tax-a / tax-c analytics coverage ' +
      'states (#2482) with a fresh, flow-seeded order — no real ingestion path ever writes ' +
      'taxRateEra (it was set exactly once, by a historical backfill migration), so those states ' +
      'are otherwise unreachable. Triple-gated: @Roles(admin) here, OL_ALLOW_TEST_FIXTURES must ' +
      'be true in the process env, and NODE_ENV must not be production (refused unconditionally, ' +
      'even with the env var set). The acting admin is recorded in the audit log. MUST NEVER be ' +
      'called against real order data — it silently excludes the order from Net Sales figures via ' +
      'the pre-rollout tax-rate-era rule.',
  })
  @ApiResponse({
    status: 200,
    description: 'Stamp applied (or already present)',
    type: MarkPreRolloutEraResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions, or TEST_FIXTURES_DISABLED' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async markPreRolloutEra(
    @Param('internalOrderId') internalOrderId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<MarkPreRolloutEraResponseDto> {
    // The feature-flag gate is checked BEFORE the DB pre-read: on a production
    // deployment (the default — the flag defaults off) this route is entirely
    // inert, and it should cost no read before that is established.
    try {
      this.testFixtureService.assertTestFixturesAllowed();
    } catch (error) {
      if (error instanceof TestFixturesDisabledException) {
        throw new ForbiddenException({
          statusCode: HttpStatus.FORBIDDEN,
          error: 'TEST_FIXTURES_DISABLED',
          message: error.message,
        });
      }
      throw error;
    }

    const order = await this.orderRecordRepository.findById(internalOrderId);
    if (!order) {
      throw orderNotFound(internalOrderId);
    }

    try {
      const applied = await this.testFixtureService.markPreRolloutEraForTesting(
        internalOrderId,
        user.id
      );
      return { applied };
    } catch (error) {
      if (error instanceof TestFixturesDisabledException) {
        throw new ForbiddenException({
          statusCode: HttpStatus.FORBIDDEN,
          error: 'TEST_FIXTURES_DISABLED',
          message: error.message,
        });
      }
      throw error;
    }
  }

  /** TypeORM may hand back a string for a timestamptz; `toDto` guards the same way. */
  private toIsoOrPassThrough(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : value;
  }

  /**
   * The entry behind each blocklist hit that is still listed (#3597): the source
   * of its value and reason, neither of which is shown once buyer data is gone.
   */
  private async loadBlocklistEntries(
    order: OrderRecord,
    holds: readonly OrderHold[]
  ): Promise<ReadonlyMap<string, BuyerBlocklistEntry>> {
    const entryIds = holds.flatMap((hold) => hold.blocklistHits.map((hit) => hit.entryId));
    if (entryIds.length === 0 || order.isBuyerDataGone) return new Map();
    const entries = await this.buyerBlocklist.findByIds(entryIds);
    return new Map(entries.map((entry) => [entry.id, entry]));
  }

  private toHoldDto(
    hold: OrderHold,
    blocklistEntries: ReadonlyMap<string, BuyerBlocklistEntry> = new Map()
  ): OrderHoldDto {
    return {
      id: hold.id,
      internalOrderId: hold.internalOrderId,
      reason: hold.reason,
      note: hold.note,
      placedByUserId: hold.placedByUserId,
      placedByService: hold.placedByService,
      // `toDto` below guards its own dates the same way: TypeORM has handed this
      // codebase a string before, and `OrderHoldRepository.toDomain` passes the
      // entity's dates through with no coercion.
      placedAt: this.toIsoOrPassThrough(hold.placedAt),
      releasedAt: hold.releasedAt ? this.toIsoOrPassThrough(hold.releasedAt) : null,
      releasedByUserId: hold.releasedByUserId,
      releaseNote: hold.releaseNote,
      blocklistHits: hold.blocklistHits.map((hit) => ({
        ...hit,
        value: blocklistEntries.get(hit.entryId)?.value ?? null,
        reason: blocklistEntries.get(hit.entryId)?.reason ?? null,
      })),
      createdAt: this.toIsoOrPassThrough(hold.createdAt),
      updatedAt: this.toIsoOrPassThrough(hold.updatedAt),
    };
  }

  private toProvisioningResumeDto(result: OrderProvisioningResumeResult): ProvisioningResumeDto {
    return {
      status: result.status,
      jobId: result.status === 'enqueued' ? result.jobId : null,
      // `enqueued` carries no reason; both other arms name theirs. The code is
      // never the caught provider message — see the resume service's docblock.
      reason: result.status === 'enqueued' ? null : result.reason,
    };
  }

  private toCancelOrderDto(result: CancelOrderResult): CancelOrderResponseDto {
    return {
      status: result.status,
      changeId: result.changeId,
      cancelledAt: result.cancelledAt ? result.cancelledAt.toISOString() : null,
      participants: result.participants.map((p) => ({ ...p })),
      otherParticipantsRelayFailed: result.otherParticipantsRelayFailed,
      voidedShipmentIds: [...result.voidedShipmentIds],
      cancelledWorkIds: [...result.cancelledWorkIds],
      stockRestoreEnqueued: result.stockRestoreEnqueued,
      correctionProposal: result.correctionProposal
        ? {
            ...result.correctionProposal,
            lines: result.correctionProposal.lines.map((line) => ({ ...line })),
          }
        : null,
      correctionUnavailableReason: result.correctionUnavailableReason,
    };
  }

  /**
   * One mapping for every refusal the cancellation service models. The machine
   * code travels in `error` (the `ORDER_ALREADY_ON_HOLD` shape) because two 409s
   * here can have different remedies and a status code alone cannot tell the
   * operator which one they are in.
   */
  private toCancellationHttpException(error: unknown): unknown {
    if (error instanceof RefundCeilingExceededException) {
      return new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        code: error.code,
        message: error.message,
        ceiling: error.ceiling,
        alreadyRefunded: error.alreadyRefunded,
        requested: error.requested,
        currency: error.currency,
      });
    }
    if (error instanceof RefundRecordContendedException) {
      // Same body the refunds controller sends, which is the code the frontend
      // already reads; two parallel confirms of one refund must not end in a 500 (E-31).
      return new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        code: error.code,
        message: error.message,
      });
    }
    if (error instanceof RefundLockUnavailableException) {
      // Nothing was recorded and nothing will be recorded later (R-16): retryable.
      return new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        error: 'Service Unavailable',
        code: error.code,
        message: error.message,
      });
    }
    if (error instanceof OrderCancellationRefusedError) {
      return new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: error.code,
        message: error.message,
        ...(error.params ? { params: error.params } : {}),
      });
    }
    if (error instanceof OrderCancellationNotFoundError) {
      return orderCancellationNotFound(error);
    }
    if (error instanceof OrderCancellationNoteRequiredError) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'ORDER_CANCEL_NOTE_REQUIRED', error.message);
    }
    if (error instanceof OrderCancellationInvalidReasonError) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'ORDER_CANCEL_REASON_INVALID', error.message, {
        reason: error.reason,
      });
    }
    if (error instanceof CancelCorrectionFailedError) {
      return new UnprocessableEntityException({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'CORRECTION_FAILED',
        message: error.message,
        failureCode: error.failureCode,
      });
    }
    return error;
  }

  private toOrderChangeDto(change: OrderChange, open: boolean): OrderChangeResponseDto {
    const raw = change.payload ?? {};
    const isCancel = change.kind === 'order.cancel_request';
    const isCorrection = change.kind === 'order.cancel_correction';
    const isDiscountCorrection = change.kind === 'order.discount_correction';
    const isDiscountRefund = change.kind === 'order.discount_refund';
    const rawLines = Array.isArray(raw['lines']) ? (raw['lines'] as unknown[]) : [];
    return {
      id: change.id,
      kind: change.kind,
      status: change.status,
      open,
      requestedAt: change.requestedAt.toISOString(),
      confirmedAt:
        change.status === 'confirmed' && change.terminalisedAt
          ? change.terminalisedAt.toISOString()
          : null,
      declinedReason: change.declinedReason,
      payload: {
        cancelRequest: isCancel
          ? {
              reason: typeof raw['reason'] === 'string' ? raw['reason'] : '',
              note: typeof raw['note'] === 'string' ? raw['note'] : null,
            }
          : null,
        correction:
          isCorrection && typeof raw['invoiceRecordId'] === 'string'
            ? {
                invoiceRecordId: raw['invoiceRecordId'],
                documentNumber:
                  typeof raw['documentNumber'] === 'string' ? raw['documentNumber'] : null,
                currency: typeof raw['currency'] === 'string' ? raw['currency'] : '',
                lines: rawLines as CancelCorrectionProposalLineDto[],
              }
            : null,
        discountCorrection:
          isDiscountCorrection && typeof raw['invoiceRecordId'] === 'string'
            ? {
                invoiceRecordId: raw['invoiceRecordId'],
                documentNumber:
                  typeof raw['documentNumber'] === 'string' ? raw['documentNumber'] : null,
                currency: typeof raw['currency'] === 'string' ? raw['currency'] : '',
                lines: readDiscountCorrectionLines(raw['lines']) ?? [],
              }
            : null,
        discountRefund:
          isDiscountRefund && typeof raw['amount'] === 'string'
            ? {
                amount: raw['amount'],
                currency: typeof raw['currency'] === 'string' ? raw['currency'] : '',
              }
            : null,
      },
    };
  }

  private async hasOpenAmendment(internalOrderId: string): Promise<boolean> {
    const ids = await this.orderChanges.findOrderIdsWithOpenAmendment([internalOrderId]);
    return ids.has(internalOrderId);
  }

  /**
   * Every held multipack line and the product its offer maps to (#3624). DETAIL
   * only; best-effort, because the banner still helps without the product. One
   * entry per line: an order can hold several, and confirming one leaves the
   * others held.
   */
  private async loadMultipackHolds(order: OrderRecord): Promise<OrderMultipackHoldDto[]> {
    if (
      order.recordStatus !== 'awaiting_mapping' ||
      !order.mappingFailureReason?.includes(`[${MULTIPACK_WITHOUT_BUNDLE_REASON_CODE}]`)
    ) {
      return [];
    }
    const holds: OrderMultipackHoldDto[] = [];
    for (const line of order.rawMultipackLines) {
      let variantId: string | null = null;
      let productName: string | null = null;
      let sku: string | null = null;
      try {
        if (line.productRef.type === 'offer') {
          variantId = await this.identifierMapping.getInternalId(
            CORE_ENTITY_TYPE.Offer,
            line.productRef.externalId,
            order.sourceConnectionId
          );
        }
        if (variantId !== null) {
          const [variant] = await this.productsService.getVariantsByIds([variantId]);
          sku = variant?.sku ?? null;
          if (variant !== undefined) {
            const [product] = await this.productsService.getProductsByIds([variant.productId]);
            productName = product?.name ?? null;
          }
        }
      } catch (error) {
        this.logger.warn(
          `Could not resolve the held multipack product for order ${order.internalOrderId}: ${(error as Error).message}`
        );
      }
      holds.push({
        lineId: line.itemId,
        packQuantity: line.packQuantity,
        lineName: line.name,
        variantId,
        productName,
        sku,
      });
    }
    return holds;
  }

  /**
   * The order's bundle lines with component names and whether the bundle has
   * changed since the order was frozen (#3624). DETAIL only. Best-effort: names
   * are display, so a failed read drops them and keeps the structure.
   */
  private async loadBundleLines(order: OrderRecord): Promise<OrderBundleLineDto[] | undefined> {
    const lines = order.bundleLines;
    if (lines.length === 0) {
      return undefined;
    }
    const variantIds = [...new Set(lines.flatMap((l) => l.components.map((c) => c.variantId)))];
    const names = new Map<string, { name: string | null; sku: string | null }>();
    const currentVersion = new Map<string, number>();
    try {
      const [variants, current] = await Promise.all([
        this.productsService.getVariantsByIds(variantIds),
        this.bundleDefinitions.findCurrentByVariantIds(lines.map((l) => l.bundleVariantId)),
      ]);
      const products = await this.productsService.getProductsByIds([
        ...new Set(variants.map((v) => v.productId)),
      ]);
      const productById = new Map(products.map((p) => [p.id, p]));
      for (const variant of variants) {
        names.set(variant.id, {
          name: productById.get(variant.productId)?.name ?? null,
          sku: variant.sku,
        });
      }
      for (const definition of current) {
        currentVersion.set(definition.variantId, definition.version);
      }
    } catch (error) {
      this.logger.warn(
        `Could not load bundle component names for order ${order.internalOrderId}: ${(error as Error).message}`
      );
    }
    return lines.map((line) => ({
      lineId: line.lineId,
      bundleVariantId: line.bundleVariantId,
      version: line.version,
      olderComposition: (currentVersion.get(line.bundleVariantId) ?? line.version) > line.version,
      components: line.components.map((component) => ({
        lineId: component.lineId,
        variantId: component.variantId,
        productId: component.productId,
        name: names.get(component.variantId)?.name ?? null,
        sku: names.get(component.variantId)?.sku ?? null,
        quantity: component.quantity,
        perUnit: component.perUnit,
        ...(component.giftSlot === true && { giftSlot: true }),
        ...(component.giftDocumentForm !== undefined && {
          giftDocumentForm: component.giftDocumentForm,
        }),
      })),
    }));
  }

  private toDto(order: OrderRecord, hasOpenAmendment = false): OrderRecordResponseDto {
    const fulfillmentState = order.fulfillmentState ?? 'not-shipped';
    return {
      internalOrderId: order.internalOrderId,
      customerId: order.customerId,
      sourceConnectionId: order.sourceConnectionId,
      sourceEventId: order.sourceEventId,
      orderSnapshot: order.orderSnapshot,
      editedInOpenLinker: order.isEditedInOpenLinker,
      editsNeedAttention: order.editsNeedAttention,
      syncStatus: order.syncStatus.map((s) => this.toSyncStatusDto(s)),
      syncAttempts: order.syncAttempts.map((a) => this.toSyncAttemptDto(a)),
      recordStatus: order.recordStatus,
      mappingFailureReason: order.mappingFailureReason,
      // `buyerTaxId` is deliberately NOT here (#3180) - it is set by `getOrder`
      // alone. See the assignment there for why.
      salesDocumentBlockReason: order.salesDocumentBlockReason,
      salesDocumentUnresolvedReason: order.salesDocumentUnresolvedReason,
      salesDocumentBlockDetail: order.salesDocumentBlockDetail,
      salesDocumentBlockParams: toSalesDocumentBlockParamsDto(order.salesDocumentBlockParams),
      destinationRoutingBlockReason: order.destinationRoutingBlockReason,
      destinationRoutingBlockDetail: order.destinationRoutingBlockDetail,
      salesDocumentBlockedAt: order.salesDocumentBlockedAt?.toISOString() ?? null,
      salesDocumentBlockReleasedAt: order.salesDocumentBlockReleasedAt?.toISOString() ?? null,
      // #2356 - on the SHARED toDto, like `packedAt` above: the badge renders on
      // the list AND the detail page, and the entity's own getter has already
      // coerced the jsonb through core's guard, so an unrecognised value is
      // absent here rather than unrenderable downstream.
      // #3963 - on the shared toDto: the list marker and the detail panel read it.
      paymentWriteback: Object.entries(order.paymentWriteback).map(
        ([destinationConnectionId, entry]) => ({
          destinationConnectionId,
          state: entry.state,
          at: entry.at,
          attempts: entry.attempts,
          reason: entry.reason ?? null,
          detail: entry.detail ?? null,
          problem: isPaymentWritebackProblem(entry),
        })
      ),
      omsAttention: order.omsAttention.map((entry) => ({
        producer: entry.producer,
        reason: entry.reason,
        detail: entry.detail ?? null,
        subjectRef: entry.subjectRef ?? null,
        since: entry.since,
      })),
      createdAt: order.createdAt instanceof Date ? order.createdAt.toISOString() : order.createdAt,
      updatedAt: order.updatedAt instanceof Date ? order.updatedAt.toISOString() : order.updatedAt,
      dispatchByAt: order.dispatchByAt ? order.dispatchByAt.toISOString() : null,
      cancelledAt: order.cancelledAt ? order.cancelledAt.toISOString() : null,
      hiddenAt: order.hiddenAt ? order.hiddenAt.toISOString() : null,
      personalDataErasedAt: order.personalDataErasedAt
        ? order.personalDataErasedAt.toISOString()
        : null,
      // Operator packed fact (#2287). Projected on the SHARED toDto, so it
      // reaches the list and the detail response from one place.
      packedAt: order.packedAt ? order.packedAt.toISOString() : null,
      packedByUserId: order.packedByUserId,
      // Buyer-note list facts (#3538) and the D7 country / repeat-buyer scalars.
      // The FULL note text is detail-only (`getOrder` sets it). Every list row
      // still carries a truncated preview of that same text, so widening who may
      // read the list widens who may read the start of the buyer's note: decide
      // a list audience as if it were the note's audience.
      hasBuyerNote: order.hasBuyerNote,
      unreadBuyerMessages: order.unreadBuyerMessages,
      isGiftOrder: order.isGiftOrder,
      hasBundle: (order.lineExpansion?.definitions.length ?? 0) > 0,
      buyerNoteState: classifyBuyerNoteForList(order.hasBuyerNote, order.buyerNoteState),
      buyerNotePreview: buildBuyerNotePreview(order.buyerNoteState),
      // The read marker is a timestamp, not free text, so the list may carry it:
      // a bulk mark-read plan needs it to tell read notes from unread ones (B-3).
      buyerNoteReadAt: order.buyerNoteReadAt ? order.buyerNoteReadAt.toISOString() : null,
      shippingCountry: order.shippingCountry,
      billingCountry: order.billingCountry,
      buyerOrderCount: order.buyerOrderCount,
      // Source-amendment fact (#2283). On the SHARED toDto for the same reason
      // as `packedAt`: one projection reaches both the list and the detail
      // response, so a follow-up list badge needs no second wiring.
      lastAmendedAt: order.lastAmendedAt ? order.lastAmendedAt.toISOString() : null,
      lastAmendmentChanges: order.lastAmendmentChanges,
      // Ship-by estimate flag (#1776): a typed, fail-safe read off the snapshot's
      // dispatch window. Erli marks its derived window `estimated: true`; Allegro
      // leaves it absent (authoritative). Narrowing lives on the entity getter.
      dispatchByEstimated: order.dispatchByEstimated,
      fulfillmentState,
      // BE-owned SLA bucket (#1108): single source of truth so the list filter +
      // badge agree. The FE renders only the live countdown off dispatchByAt.
      slaState: deriveSlaState(order.dispatchByAt, order.fulfillmentState, new Date()),
      // BE-owned derived lifecycle phase (#2309, ADR-059). Produced by the ONE
      // pure derivation, whose SQL twin backs `?phase=` — so the badge and the
      // filter agree. On the SHARED toDto, so list and detail read it from one
      // place. Clock-free, unlike slaState above: no `new Date()` here, and none
      // inside. Each not-yet-persisted input carries the wave that wires it, so
      // the wiring points stay greppable.
      lifecyclePhase: deriveOrderLifecyclePhase({
        cancelledAt: order.cancelledAt ?? null,
        fulfillmentState: order.fulfillmentState,
        // #2340 — the denormalised projection of the open `order_holds` row.
        // Read here rather than through `IOrderHoldService` because `toDto` runs
        // per row on the paged list; the SQL twin's `held` arm reads the same
        // column, which is what keeps this badge and `?phase=held` in agreement.
        activeHoldReason: order.activeHoldReason,
        // #3540 - an OPEN `order.*` change (an operator cancel awaiting its
        // channel). Supplied by the caller because it is one batched read per
        // page, not a column; the SQL twin tests the same fact.
        hasOpenAmendment,
        recordStatus: order.recordStatus,
        authority: DEFAULT_LIFECYCLE_AUTHORITY, // Wave 4 binds this per order at ingestion
        vendorDeclaredPhase: null, // Wave 4 — posture-B columns
      }),
      // Typed projection of the source delivery method (#1791/#1792) so the
      // #1794 Add-mapping deep link reads named fields, not the untyped
      // orderSnapshot blob. Read off the OrderRecord getters; null when absent.
      sourceDeliveryMethodId: order.sourceDeliveryMethodId,
      sourceDeliveryMethodName: order.sourceDeliveryMethodName,
      // #2341 — the ONE hold fact the list gets, and it is free: the column is
      // already loaded, so no query is added per row. `activeHold` /
      // `holdHistory` stay detail-only because those ARE a query per row.
      // #2340's display cache: a badge may render it, no gate may read it.
      activeHoldReason: order.activeHoldReason,
      // #3455 — free for the same reason: the column is already loaded, and the
      // entity has already coerced it through core's guard.
      fulfillmentRoutingSkipReason: order.fulfillmentRoutingSkipReason,
      // #3485 — free for the same reason; the entity coerced the reason already.
      fulfillmentBlockReason: order.fulfillmentBlock?.reason ?? null,
      fulfillmentBlockDetail: order.fulfillmentBlock?.detail ?? null,
      // #3294 - free: the column is already loaded and the entity folds an
      // unreported value into `unknown`, so a consumer never sees null here.
      paymentMethod: order.paymentMethodOrUnknown,
    };
  }

  /**
   * Neutral invoice projection (#1224, ADR-026) merged into the order-detail
   * snapshot. `invoiceId` is the internal record id the UPO download endpoint
   * keys on; `confirmationDocumentAvailable` is true only when the invoice
   * is cleared (`regulatoryStatus === 'accepted'`) — it gates the FE download
   * action. No regime/provider vocabulary crosses here.
   */
  private toInvoiceProjection(record: InvoiceRecord): OrderInvoiceProjectionDto {
    const confirmationDocumentAvailable =
      record.status === 'issued' && record.regulatoryStatus === 'accepted';
    return {
      invoiceId: record.id,
      documentType: record.documentType,
      status: record.status,
      regulatoryStatus: record.regulatoryStatus,
      clearanceReference: record.clearanceReference,
      confirmationDocumentAvailable,
      blocksIssuanceElsewhere: record.blocksIssuanceElsewhere,
      unlinkedCatalogueLines: record.unlinkedCatalogueLines,
      warehouseReleaseOutcome: record.warehouseReleaseOutcome,
      warehouseReleaseNumber: record.warehouseReleaseNumber,
    };
  }

  /**
   * Batched delivery-routing resolution for a page of orders (#1791). Queries
   * `IFulfillmentRoutingService.resolveBatch` once for every order that
   * carries a source delivery method (`OrderRecord.sourceDeliveryMethodId`,
   * the same key the shipping dispatch seam resolves against) — the service
   * itself further collapses that into one repository read per distinct
   * `sourceConnectionId`, so this stays a small, fixed number of DB round
   * trips regardless of page size, not an N+1 per order.
   */
  private async resolveDeliveryForOrders(
    orders: OrderRecord[]
  ): Promise<
    Map<string, { resolution: OrderDeliveryResolutionDto; rider: OrderDeliveryRiderDto }>
  > {
    const ordersWithMethod = orders.filter(
      (order): order is OrderRecord & { sourceDeliveryMethodId: string } =>
        order.sourceDeliveryMethodId !== null
    );
    if (ordersWithMethod.length === 0) {
      return new Map();
    }
    const resolutions = await this.fulfillmentRouting.resolveBatch(
      ordersWithMethod.map((order) => ({
        sourceConnectionId: order.sourceConnectionId,
        sourceDeliveryMethodId: order.sourceDeliveryMethodId,
        deliveryKind: order.deliveryKind,
      }))
    );
    // Rider inputs carry each order's resolution `source` (#1791) — the rider
    // only fires on `default`. The service reads carrier state once for the
    // whole batch (it is order-independent), so this stays cheap.
    const riders = await this.deliveryRider.resolveBatch(
      ordersWithMethod.map((order, i) => this.toRiderInput(order, resolutions[i]))
    );
    return new Map(
      ordersWithMethod.map((order, i) => [
        order.internalOrderId,
        {
          resolution: this.toDeliveryResolutionDto(resolutions[i]),
          rider: this.toDeliveryRiderDto(riders[i]),
        },
      ])
    );
  }

  private toDeliveryResolutionDto(
    resolution: FulfillmentRoutingResolution
  ): OrderDeliveryResolutionDto {
    return {
      source: resolution.source,
      processorKind: resolution.processorKind,
      processorConnectionId: resolution.processorConnectionId,
      processorAvailable: resolution.processorAvailable,
      parcelProfile: resolution.parcelProfile
        ? ParcelProfileResponseDto.fromDomain(resolution.parcelProfile)
        : null,
    };
  }

  /**
   * Build the delivery-rider input (#1792) from an order + its #1791 routing
   * resolution. The rider's `resolutionSource` is the resolution's `source`, so
   * a live `rule`-resolved order short-circuits to `none` inside the service;
   * `routedProcessorDisabled` (#1799) flags a `rule` whose processor connection
   * is not active, driving the `disabled` (*Enable {carrier}*) rider.
   */
  private toRiderInput(
    order: OrderRecord,
    resolution: FulfillmentRoutingResolution
  ): DeliveryRiderInput {
    return {
      sourceConnectionId: order.sourceConnectionId,
      sourceDeliveryMethod: {
        name: order.sourceDeliveryMethodName,
        typeId: order.sourceDeliveryMethodId,
      },
      resolutionSource: resolution.source,
      routedProcessorDisabled: resolution.source === 'rule' && !resolution.processorAvailable,
    };
  }

  private toDeliveryRiderDto(rider: DeliveryRiderResolution): OrderDeliveryRiderDto {
    return {
      rider: rider.rider,
      ...(rider.candidateCarrier ? { candidateCarrier: rider.candidateCarrier } : {}),
    };
  }

  private toSyncStatusDto(s: OrderSyncStatus): OrderSyncStatusResponseDto {
    return {
      destinationConnectionId: s.destinationConnectionId,
      status: s.status,
      syncedAt: s.syncedAt instanceof Date ? s.syncedAt.toISOString() : s.syncedAt ?? null,
      externalOrderId: s.externalOrderId ?? null,
      externalOrderNumber: s.externalOrderNumber ?? null,
      error: s.error ?? null,
      deliveryUpdate: s.deliveryUpdate
        ? {
            outcome: s.deliveryUpdate.outcome,
            reason: s.deliveryUpdate.reason ?? null,
            detail: s.deliveryUpdate.detail ?? null,
            at: s.deliveryUpdate.at.toISOString(),
          }
        : null,
    };
  }

  private toSyncAttemptDto(a: SyncAttempt): SyncAttemptResponseDto {
    return {
      destinationConnectionId: a.destinationConnectionId,
      status: a.status,
      attemptedAt: a.attemptedAt instanceof Date ? a.attemptedAt.toISOString() : a.attemptedAt,
      error: a.error ?? null,
      externalOrderId: a.externalOrderId ?? null,
      externalOrderNumber: a.externalOrderNumber ?? null,
    };
  }
}

function toSourceChangeResult(
  result: SourceAmendmentReconcileResult
): SourceChangeResultResponseDto {
  return {
    outcome: result.outcome,
    cause: result.cause,
    lines: result.lines.map((line) => ({
      orderLineId: line.orderLineId,
      from: line.from,
      to: line.to,
    })),
  };
}
