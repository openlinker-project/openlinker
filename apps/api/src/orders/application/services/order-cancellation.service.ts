/**
 * Order Cancellation Service (#3540, ADR-044, D37)
 *
 * The operator's "cancel this order" as an ADR-044 proposal: OpenLinker asks the
 * SOURCE to cancel, the source disposes, and OpenLinker confirms from what the
 * source answered. It orchestrates seams that already exist - the change record,
 * shipment voiding, the lifecycle relay, the stock-restore job, fulfilment work
 * cancellation, and the invoice correction - and owns only their ORDER.
 *
 * ## Why this lives in `apps/api` and not in `libs/core/src/orders`
 *
 * It needs `shipping`, and `shipping` already depends on `orders`
 * (`ShippingModule` imports `OrdersModule`), so an `orders -> shipping` edge would
 * be a module cycle. The host app's interface layer is where the repo composes
 * exactly this shape (`SourceFulfillmentStatusService`, the shortfall
 * projection), and everything it touches is reached through an `I*Service`.
 *
 * ## The order of effects is the design
 *
 * 1. Gates (all 409, nothing written): already cancelled, already shipped, fiscal
 *    receipt, unsettled invoice, work a holder accepted (soft, acknowledgeable).
 *    Last, the channel's own rule (`IOrderCancelPreflightService`): a channel may
 *    allow a cancel only after a refund. It is asked before the label is voided,
 *    and a channel that has a rule and cannot be asked refuses the cancel.
 * 2. Open the `order.cancel_request` row. A row already open means a cancel is in
 *    flight (the TTL is ADR-044's mandated way out of a hung one).
 * 3. Void every outstanding label. A carrier that cannot void aborts the cancel
 *    BEFORE the channel hears anything: a cancelled order with a live label is the
 *    worse state, so the order is simply not cancelled.
 * 4. Tell the SOURCE first. Only when it accepts (or has no verb to refuse with)
 *    are the other participants told and the order marked cancelled. A refusal
 *    declines the row and leaves the order live.
 * 5. Apply: confirm, `markCancelled`, enqueue the stock restore, then the shared
 *    cleanup (`IOrderCancellationEffectsService`): cancel the fulfilment work,
 *    release the order's hold, and for an invoiced order open the credit
 *    proposal. The cleanup is shared with ingestion because a source that
 *    confirms a pending cancel LATER, by observation, owes the same cleanup.
 *
 * A channel whose answer is UNKNOWN (the relay threw, the adapter THREW mid-call
 * - a timeout or 5xx may have been applied - or the adapter could not be built)
 * leaves the row open and reports `pending`: guessing "applied" would
 * cancel locally an order the channel still sells, and guessing "refused" would
 * discard a cancel it may have taken.
 *
 * ## What it deliberately does not do
 *
 * - The operator's `note` is NEVER relayed; only the closed reason code is. A free
 *   text field an operator wrote for colleagues must not become a message to a
 *   marketplace.
 * - It does not ask an accepting external holder to give the work back. That is a
 *   negotiation the holder may refuse (ADR-054); the soft gate is the operator
 *   acknowledging the work is cancelled underneath it.
 * - It never issues the credit note itself. Issuing a correction to a tax
 *   authority cannot be withdrawn, so the proposal waits for `confirmChange`.
 *
 * @module apps/api/src/orders/application/services
 * @implements {IOrderCancellationService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  FISCAL_REGISTRATION_SERVICE_TOKEN,
  type IFiscalRegistrationService,
} from '@openlinker/core/fiscalization';
import {
  FULFILLMENT_ORDER_CANCELLATION_SERVICE_TOKEN,
  type IFulfillmentOrderCancellationService,
} from '@openlinker/core/fulfillment';
import {
  buildOriginalDocumentFromIssuedRecord,
  classifyInvoiceFailure,
  INVOICE_SERVICE_TOKEN,
  type IInvoiceService,
  type CorrectionLine,
  type InvoiceRecord,
} from '@openlinker/core/invoicing';
import {
  CANCEL_ABANDONED_LABEL_NOT_VOIDABLE,
  cancelRequestTargetRef,
  DuplicateRefundRecordException,
  isOrderCancelReason,
  ORDER_CANCEL_PREFLIGHT_SERVICE_TOKEN,
  ORDER_CANCELLATION_EFFECTS_SERVICE_TOKEN,
  ORDER_CHANGE_SERVICE_TOKEN,
  ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
  OPERATOR_ORDER_ORIGIN_ID,
  orderCancelReasonRequiresNote,
  orderStockRestoreDedupeKey,
  type IOrderCancelPreflightService,
  type IOrderCancellationEffectsService,
  type IOrderChangeService,
  type IOrderLifecycleRelayService,
  type OrderCancelCorrectionPayload,
  type IOrderRecordService,
  type IOrderRefundService,
  type OrderChange,
  type OrderLifecycleRelayTargetResult,
  type OrderRecord,
} from '@openlinker/core/orders';
import {
  SHIPMENT_CANCELLATION_SERVICE_TOKEN,
  SHIPMENT_QUERY_SERVICE_TOKEN,
  SHIPMENT_STATUS,
  SHIPPING_METHOD,
  type IShipmentCancellationService,
  type IShipmentQueryService,
  type Shipment,
} from '@openlinker/core/shipping';
import {
  SYNC_JOB_QUEUE_TOKEN,
  SYNC_LOCK_TOKEN,
  type SyncJobQueuePort,
  type SyncLockPort,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import {
  CancelCorrectionFailedError,
  OrderCancellationInvalidReasonError,
  OrderCancellationNoteRequiredError,
  OrderCancellationNotFoundError,
  OrderCancellationRefusedError,
} from '../errors/order-cancellation.errors';
import type { IOrderCancellationService } from '../interfaces/order-cancellation.service.interface';
import {
  cancelCorrectionIdempotencyKey,
  type CancelOrderInput,
  type CancelOrderResult,
  type CancelParticipantEffect,
  type CancelParticipantOutcome,
  type ConfirmOrderChangeInput,
  type ConfirmOrderChangeResult,
} from '../types/order-cancellation.types';

/**
 * The per-order lock only has to cover gate-read -> open of the request row; once
 * the row exists a peer's own `openOrReuse` sees it. Single-shot, no heartbeat -
 * the `order-refund-lock` shape. The gates include one question to the channel, so
 * this must stay above `ORDER_CANCEL_PREFLIGHT_BUDGET_MS`.
 */
export const ORDER_CANCEL_LOCK_TTL_MS = 30_000;

/**
 * A channel's failure text is shown to the operator and stored on the request, but
 * adapters embed the transport URL they called (an internal host in some deployments)
 * and end their sentences with a period of their own (C-5).
 */
function operatorSafeDetail(detail: string): string {
  return detail
    .replace(/:?\s*https?:\/\/\S+/gi, '')
    .replace(/[\s.]+$/, '')
    .trim();
}

function orderCancelLockKey(internalOrderId: string): string {
  return `order:cancel:${internalOrderId}`;
}

/** Shipment statuses past which nothing can be voided: the parcel is with the carrier or the buyer. */
const LEFT_THE_BUILDING_STATUSES: readonly string[] = [
  SHIPMENT_STATUS.InTransit,
  SHIPMENT_STATUS.Delivered,
];

/** The only statuses a label OpenLinker bought can still be voided from. */
const VOIDABLE_SHIPMENT_STATUSES: readonly string[] = [
  SHIPMENT_STATUS.Draft,
  SHIPMENT_STATUS.Generated,
];

const CANCEL_CORRECTION_SPEC: CorrectionKindSpec = {
  noun: 'correction',
  expiredHint: 'Correct the invoice from the invoice page instead.',
  idempotencyKey: cancelCorrectionIdempotencyKey,
  toCorrectionLine: (line) => ({
    originalLineNumber: line['originalLineNumber'] as number,
    newQuantity: line['newQuantity'] as number,
  }),
};

const DISCOUNT_CORRECTION_SPEC: CorrectionKindSpec = {
  noun: 'correction',
  expiredHint: 'Correct the invoice from the invoice page instead.',
  idempotencyKey: (changeId) => `discount-correction:${changeId}`,
  refuseWhenSuperseded: true,
  toCorrectionLine: (line) => ({
    originalLineNumber: line['originalLineNumber'] as number,
    newUnitPriceGross: line['newUnitPriceGross'] as number,
  }),
};


/** Shape persisted in `order.discount_refund.payload` (#3543). */
interface DiscountRefundPayload {
  readonly amount: string;
  readonly currency: string;
  readonly reason: 'other';
  readonly note: string | null;
}

/** What differs between the two correction kinds when one is confirmed. */
interface CorrectionKindSpec {
  readonly noun: string;
  readonly expiredHint: string;
  /** Derived from the change id, never wall-clock, so a retried confirm re-sends the same key. */
  readonly idempotencyKey: (changeId: string) => string;
  /** Discount corrections are overtaken by a cancellation or a later correction (B-31). */
  readonly refuseWhenSuperseded?: boolean;
  readonly toCorrectionLine: (line: Record<string, unknown>) => CorrectionLine;
}

@Injectable()
export class OrderCancellationService implements IOrderCancellationService {
  private readonly logger = new Logger(OrderCancellationService.name);

  constructor(
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(ORDER_CHANGE_SERVICE_TOKEN)
    private readonly changes: IOrderChangeService,
    @Inject(ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN)
    private readonly relay: IOrderLifecycleRelayService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipmentQuery: IShipmentQueryService,
    @Inject(SHIPMENT_CANCELLATION_SERVICE_TOKEN)
    private readonly shipmentCancellation: IShipmentCancellationService,
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoices: IInvoiceService,
    @Inject(FISCAL_REGISTRATION_SERVICE_TOKEN)
    private readonly fiscal: IFiscalRegistrationService,
    @Inject(FULFILLMENT_ORDER_CANCELLATION_SERVICE_TOKEN)
    private readonly fulfillmentCancellation: IFulfillmentOrderCancellationService,
    @Inject(SYNC_JOB_QUEUE_TOKEN)
    private readonly jobQueue: SyncJobQueuePort,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly lock: SyncLockPort,
    @Inject(ORDER_CANCELLATION_EFFECTS_SERVICE_TOKEN)
    private readonly effects: IOrderCancellationEffectsService,
    @Inject(ORDER_REFUND_SERVICE_TOKEN)
    private readonly refunds: IOrderRefundService,
    @Inject(ORDER_CANCEL_PREFLIGHT_SERVICE_TOKEN)
    private readonly preflight: IOrderCancelPreflightService
  ) {}

  async cancelOrder(input: CancelOrderInput): Promise<CancelOrderResult> {
    if (!isOrderCancelReason(input.reason)) {
      // The DTO already refuses this; the service is a seam other callers (MCP,
      // bulk actions) will reach, so it does not trust its caller.
      throw new OrderCancellationInvalidReasonError(String(input.reason));
    }
    if (orderCancelReasonRequiresNote(input.reason) && !input.note?.trim()) {
      throw new OrderCancellationNoteRequiredError();
    }

    const lockKey = orderCancelLockKey(input.internalOrderId);
    const token = await this.lock.acquire(lockKey, ORDER_CANCEL_LOCK_TTL_MS);
    if (token === null) {
      throw new OrderCancellationRefusedError(
        'ORDER_CANCEL_CONTENDED',
        'Another cancellation of this order is being processed. Wait a moment and check the order before trying again.'
      );
    }
    try {
      return await this.runCancel(input);
    } finally {
      await this.lock.release(lockKey, token);
    }
  }

  private async runCancel(input: CancelOrderInput): Promise<CancelOrderResult> {
    const order = await this.orderRecords.getOrderRecord(input.internalOrderId);
    if (!order) {
      throw new OrderCancellationNotFoundError(`Order not found: ${input.internalOrderId}`, {
        orderId: input.internalOrderId,
      });
    }

    const shipments = await this.shipmentQuery.getOutboundByOrderId(input.internalOrderId);
    await this.assertCancellable(order, shipments, input.acknowledgeAcceptedWork);
    await this.assertChannelAllowsCancel(order);

    const { change, opened } = await this.changes.openOrReuse({
      internalOrderId: input.internalOrderId,
      kind: 'order.cancel_request',
      targetRef: cancelRequestTargetRef(input.internalOrderId),
      payload: { reason: input.reason, note: input.note?.trim() ? input.note.trim() : null },
      requestedBy: input.actorUserId,
      requestedAt: new Date(),
    });
    if (!opened) {
      throw new OrderCancellationRefusedError(
        'ORDER_CANCEL_IN_FLIGHT',
        'A cancellation of this order is already waiting for the sales channel to answer. It stops waiting after a while; check the order and try again then.'
      );
    }

    const voidedShipmentIds = await this.voidLabels(shipments, change);

    const source = await this.tellSource(order, input.reason, change);
    if (source.verdict === 'pending') {
      return this.emptyResult('pending', change.id, source.participants, voidedShipmentIds);
    }
    if (source.verdict === 'refused') {
      await this.changes.decline(change.id, operatorSafeDetail(source.detail));
      const voidedNote =
        voidedShipmentIds.length > 0
          ? ` ${String(voidedShipmentIds.length)} shipment(s) had already been cancelled (a bought label voided with the carrier) and stay cancelled.`
          : '';
      throw new OrderCancellationRefusedError(
        'CHANNEL_REFUSED_CANCEL',
        `The sales channel refused the cancellation: ${operatorSafeDetail(source.detail)}.${voidedNote}`
      );
    }

    const others = await this.tellOtherParticipants(order, input.reason);
    return this.applyCancellation(
      order,
      change,
      input,
      [...source.participants, ...others.participants],
      others.relayFailed,
      voidedShipmentIds
    );
  }

  /** Every refusal that needs no write to decide. Order is the order the operator reads them in. */
  private async assertCancellable(
    order: OrderRecord,
    shipments: readonly Shipment[],
    acknowledgeAcceptedWork: boolean
  ): Promise<void> {
    if (order.cancelledAt !== null) {
      throw new OrderCancellationRefusedError(
        'ORDER_ALREADY_CANCELLED',
        'This order is already cancelled.'
      );
    }

    // Only a label OpenLinker bought and has not yet handed over can be voided
    // (draft / generated). Anything else is a parcel the channel already believes
    // shipped: an OL shipment that was `dispatched` (the marketplace was told),
    // one with the carrier, or a marketplace-OBSERVED (branch-1, `omp`) row with
    // no OL label to void at all (B-20 / C-37). Attempting a void on those would
    // end in LABEL_NOT_VOIDABLE after work was already started; say so up front.
    // The rollup reads `dispatched` as soon as a label is generated, so it cannot
    // veto a cancel while OL still holds a label it can void (C-6): the shipment
    // statuses are the authority there, and the rollup only decides when none exist.
    const holdsVoidableLabel = shipments.some((s) => VOIDABLE_SHIPMENT_STATUSES.includes(s.status));
    const marketplaceSaysShipped =
      !holdsVoidableLabel &&
      (order.fulfillmentState === 'dispatched' || order.fulfillmentState === 'delivered');
    const alreadyShipped = shipments.some(
      (s) =>
        LEFT_THE_BUILDING_STATUSES.includes(s.status) ||
        s.status === SHIPMENT_STATUS.Dispatched ||
        (s.shippingMethod === SHIPPING_METHOD.Omp &&
          s.status !== SHIPMENT_STATUS.Cancelled &&
          s.status !== SHIPMENT_STATUS.Failed)
    );
    if (alreadyShipped || marketplaceSaysShipped) {
      throw new OrderCancellationRefusedError(
        'ORDER_ALREADY_SHIPPED',
        'This order has already shipped, so it cannot be cancelled. Use the returns flow when the parcel comes back.'
      );
    }

    const registrations = await this.fiscal.getByOrderId(order.internalOrderId);
    if (registrations.some((r) => r.blocksFurtherRegistration)) {
      throw new OrderCancellationRefusedError(
        'ORDER_HAS_FISCAL_RECEIPT',
        'A fiscal receipt was registered for this order. The receipt must be returned at the fiscal printer, and the order cannot be cancelled in OpenLinker.'
      );
    }

    // The gate reads the latest record that BLOCKS issuance, not the newest row:
    // a later failed/rejected attempt does not block anything and must not mask
    // an issued document either (B-19).
    const invoiceRecords = await this.invoices.listInvoicesForOrders([order.internalOrderId]);
    const blocking = invoiceRecords.find((record) => record.blocksIssuanceElsewhere);
    if (blocking && blocking.status !== 'issued') {
      throw new OrderCancellationRefusedError(
        'INVOICE_NOT_SETTLED',
        'The invoice for this order has not finished issuing, so it cannot be corrected yet. Wait for it to settle, then cancel.'
      );
    }

    const works = await this.fulfillmentCancellation.summarizeForOrder(order.internalOrderId);
    const underway = works.some(
      (w) =>
        (w.status === 'in_progress' || w.requestStatus === 'accepted') &&
        w.status !== 'cancelled' &&
        w.status !== 'closed' &&
        w.status !== 'incomplete'
    );
    if (underway && !acknowledgeAcceptedWork) {
      throw new OrderCancellationRefusedError(
        'ORDER_WORK_ACCEPTED_NEEDS_ACK',
        'Someone has already accepted or started picking this order. Cancelling cancels that work underneath them. Confirm to go ahead.'
      );
    }
  }

  /**
   * The channel's own rule, asked last because it is the only gate that leaves
   * OpenLinker, and before any write: `voidLabels` cannot be undone.
   */
  private async assertChannelAllowsCancel(order: OrderRecord): Promise<void> {
    const verdict = await this.preflight
      .check({
        internalOrderId: order.internalOrderId,
        sourceConnectionId: order.sourceConnectionId,
      })
      .catch((error: unknown) => {
        this.logger.error(
          `The cancel check of order ${order.internalOrderId} failed: ${error instanceof Error ? error.message : String(error)}`,
          error instanceof Error ? error.stack : undefined
        );
        throw new OrderCancellationRefusedError(
          'CHANNEL_CANCEL_CHECK_FAILED',
          'OpenLinker could not check with the sales channel whether this order can be cancelled, so nothing was changed. Try again in a moment.'
        );
      });
    if (verdict.status === 'allowed') return;

    const channel = verdict.channelName;
    if (verdict.status === 'unknown') {
      throw new OrderCancellationRefusedError(
        'CHANNEL_CANCEL_CHECK_FAILED',
        `OpenLinker could not check with ${channel} whether this order can be cancelled, so nothing was changed. Try again in a moment.`,
        { channel }
      );
    }
    if (verdict.status === 'not-ready') {
      throw new OrderCancellationRefusedError(
        'CHANNEL_CONNECTION_NOT_READY',
        `OpenLinker cannot ask ${channel} whether this order can be cancelled, because the connection is not ready. Nothing was changed. Check that the connection is on, that Order source is on and that the connection test passes, then cancel the order again.`,
        { channel }
      );
    }
    switch (verdict.reason) {
      case 'refund-required':
        throw new OrderCancellationRefusedError(
          'CHANNEL_CANNOT_CANCEL_PAID_ORDER',
          `${channel} does not allow cancelling a paid order. Refund it in the ${channel} panel, then cancel it here.`,
          { channel }
        );
      case 'refund-in-progress':
        throw new OrderCancellationRefusedError(
          'CHANNEL_REFUND_NOT_SETTLED',
          `The refund for this order is still in progress in ${channel}. Wait until it is paid, then cancel the order here. Do not refund it again.`,
          { channel }
        );
    }
  }

  /**
   * Void every outstanding label. A carrier that cannot void aborts the cancel:
   * the request row is abandoned and nothing has been said to any channel.
   * Labels voided before a later one fails stay voided - a void cannot be undone -
   * and the refusal names how many.
   */
  private async voidLabels(shipments: readonly Shipment[], change: OrderChange): Promise<string[]> {
    const voided: string[] = [];
    for (const shipment of shipments) {
      if (!VOIDABLE_SHIPMENT_STATUSES.includes(shipment.status)) continue;
      try {
        await this.shipmentCancellation.cancel(shipment.id);
        voided.push(shipment.id);
      } catch (error) {
        await this.changes.abandon(change.id, CANCEL_ABANDONED_LABEL_NOT_VOIDABLE);
        const reason = operatorSafeDetail(error instanceof Error ? error.message : String(error));
        this.logger.warn(
          `order_cancel_label_not_voidable order=${change.internalOrderId} shipment=${shipment.id}: ${reason}`
        );
        const alreadyVoided =
          voided.length > 0
            ? ` ${String(voided.length)} other label(s) were already voided and stay voided.`
            : '';
        throw new OrderCancellationRefusedError(
          'LABEL_NOT_VOIDABLE',
          `The shipping label for this order could not be voided, so the order was not cancelled: ${reason}.${alreadyVoided}`
        );
      }
    }
    return voided;
  }

  private async tellSource(
    order: OrderRecord,
    reason: string,
    change: OrderChange
  ): Promise<
    | { verdict: 'applied'; participants: CancelParticipantOutcome[] }
    | { verdict: 'pending'; participants: CancelParticipantOutcome[] }
    | { verdict: 'refused'; participants: CancelParticipantOutcome[]; detail: string }
  > {
    let targets: readonly OrderLifecycleRelayTargetResult[];
    try {
      const result = await this.relay.relay({
        internalOrderId: order.internalOrderId,
        originConnectionId: OPERATOR_ORDER_ORIGIN_ID,
        onlyConnectionIds: [order.sourceConnectionId],
        event: { type: 'cancelled', reason },
      });
      targets = result.targets;
    } catch (error) {
      this.logger.error(
        `order_cancel_relay_threw order=${order.internalOrderId} change=${change.id}; leaving the request open`,
        error instanceof Error ? error.stack : undefined
      );
      return { verdict: 'pending', participants: [] };
    }

    const sourceResult = targets.find((t) => t.connectionId === order.sourceConnectionId);
    if (!sourceResult) {
      // No order mapping on the source: there is nobody to ask, which is the
      // same fact as a source with no cancel verb.
      return { verdict: 'applied', participants: [] };
    }
    const participant = this.toParticipant(sourceResult, 'source');

    if (sourceResult.outcome === 'rejected' && sourceResult.adapterThrew) {
      // The adapter THREW (timeout, 5xx, reset): the channel never said no and
      // may have applied the cancel before the connection dropped. Declining the
      // row would discard a cancel it may have taken (B-16); leave it open, and
      // let the observed cancellation or the TTL settle it.
      this.logger.warn(
        `order_cancel_source_write_threw order=${order.internalOrderId} change=${change.id}: ${sourceResult.detail ?? 'no detail'}; leaving the request open`
      );
      return { verdict: 'pending', participants: [participant] };
    }
    if (sourceResult.outcome === 'rejected') {
      return {
        verdict: 'refused',
        participants: [participant],
        detail: operatorSafeDetail(sourceResult.detail ?? 'no reason given'),
      };
    }
    if (
      sourceResult.outcome === 'unsupported' &&
      sourceResult.unsupportedReason === 'adapter-unresolved'
    ) {
      return { verdict: 'pending', participants: [participant] };
    }
    return { verdict: 'applied', participants: [participant] };
  }

  private async tellOtherParticipants(
    order: OrderRecord,
    reason: string
  ): Promise<{ participants: CancelParticipantOutcome[]; relayFailed: boolean }> {
    try {
      const result = await this.relay.relay({
        internalOrderId: order.internalOrderId,
        originConnectionId: OPERATOR_ORDER_ORIGIN_ID,
        authoredByConnectionId: order.sourceConnectionId,
        event: { type: 'cancelled', reason },
      });
      return {
        participants: result.targets.map((t) => this.toParticipant(t, 'destination')),
        relayFailed: false,
      };
    } catch (error) {
      // The source already accepted, so the order IS cancelled; failing here would
      // strand it half-applied. Report that the rest were not told instead.
      this.logger.error(
        `order_cancel_destination_relay_threw order=${order.internalOrderId}`,
        error instanceof Error ? error.stack : undefined
      );
      return { participants: [], relayFailed: true };
    }
  }

  private toParticipant(
    target: OrderLifecycleRelayTargetResult,
    role: 'source' | 'destination'
  ): CancelParticipantOutcome {
    return {
      connectionId: target.connectionId,
      role,
      effect: this.effectOf(target),
      detail: target.detail ? operatorSafeDetail(target.detail) : null,
    };
  }

  private effectOf(target: OrderLifecycleRelayTargetResult): CancelParticipantEffect {
    switch (target.outcome) {
      case 'applied':
        return target.scope === 'stock-only' ? 'stock-restored-only' : 'notified';
      case 'rejected':
        return target.adapterThrew ? 'unreachable' : 'refused';
      case 'unsupported':
        return target.unsupportedReason === 'adapter-unresolved' ? 'unreachable' : 'not-supported';
    }
  }

  private async applyCancellation(
    order: OrderRecord,
    change: OrderChange,
    input: CancelOrderInput,
    participants: readonly CancelParticipantOutcome[],
    otherParticipantsRelayFailed: boolean,
    voidedShipmentIds: readonly string[]
  ): Promise<CancelOrderResult> {
    // A peer may have confirmed first: the source's own cancellation webhook can
    // reach ingestion (which confirms the open request from observation) before
    // this call gets here. The effects below are all idempotent - `markCancelled`
    // is first-write-wins, the stock-restore job dedupes on a shared key, work
    // cancellation is a guarded UPDATE and the proposal is `openOrReuse` - so
    // they run regardless of who won the confirm, rather than being skipped and
    // leaving work live or the credit unproposed.
    await this.changes.confirm(change.id, input.actorUserId);
    await this.changes.claimApplied(change.id);

    const cancelledAt = new Date();
    await this.orderRecords.markCancelled(order.internalOrderId, cancelledAt);

    const stockRestoreEnqueued = await this.enqueueStockRestore(order);
    const cleanup = await this.effects.applyEffects({
      internalOrderId: order.internalOrderId,
      cancelledAt,
      reason: input.reason,
      actorUserId: input.actorUserId,
      // Labels were voided above, before the channel was asked.
      voidLabels: false,
    });

    return {
      status: 'cancelled',
      changeId: change.id,
      cancelledAt,
      participants,
      otherParticipantsRelayFailed,
      voidedShipmentIds,
      cancelledWorkIds: cleanup.cancelledWorkIds,
      stockRestoreEnqueued,
      correctionProposal: cleanup.correctionProposal,
      correctionUnavailableReason: cleanup.correctionUnavailableReason,
    };
  }

  private async enqueueStockRestore(order: OrderRecord): Promise<boolean> {
    try {
      await this.jobQueue.enqueue({
        type: 'marketplace.offer.stockRestore',
        connectionId: order.sourceConnectionId,
        payload: { schemaVersion: 1, internalOrderId: order.internalOrderId },
        options: {
          dedupeKey: orderStockRestoreDedupeKey(order.sourceConnectionId, order.internalOrderId),
        },
      });
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to enqueue stock-restore for operator-cancelled order ${order.internalOrderId}; stock will NOT be auto-restored`,
        error instanceof Error ? error.stack : undefined
      );
      return false;
    }
  }

  async confirmChange(input: ConfirmOrderChangeInput): Promise<ConfirmOrderChangeResult> {
    const change = await this.changes.findById(input.changeId);
    // Ownership BEFORE any write: a change id belonging to another order is
    // indistinguishable from an absent one, and neither may be probed.
    if (!change || change.internalOrderId !== input.internalOrderId) {
      throw new OrderCancellationNotFoundError(
        `Change not found on order ${input.internalOrderId}: ${input.changeId}`,
        { orderId: input.internalOrderId, changeId: input.changeId }
      );
    }

    switch (change.kind) {
      case 'order.cancel_correction':
        return this.confirmCorrection(change, input, CANCEL_CORRECTION_SPEC);
      case 'order.discount_correction':
        return this.confirmCorrection(change, input, DISCOUNT_CORRECTION_SPEC);
      case 'order.discount_refund':
        return this.confirmDiscountRefund(change, input);
      case 'order.cancel_request':
      case 'return.decline':
      case 'return.authorize':
      case 'return.invoice_correction':
      // An operator edit (#3542) is confirmed at write time; nothing is left to confirm.
      case 'order.address_change':
      case 'order.line_quantity_change':
      case 'order.delivery_method_change':
      case 'order.discount_change':
      case 'order.gift_added':
      // #3961: an acceptance of a source change is confirmed when it is made.
      case 'order.source_change_accept':
        throw new OrderCancellationRefusedError(
          'CHANGE_KIND_NOT_CONFIRMABLE',
          `A change of kind ${change.kind} is not confirmed here.`
        );
    }
  }

  private async confirmCorrection(
    change: OrderChange,
    input: ConfirmOrderChangeInput,
    spec: CorrectionKindSpec
  ): Promise<ConfirmOrderChangeResult> {
    this.assertOpenToConfirm(change, spec.noun, spec.expiredHint);

    const payload = this.readCorrectionPayload(change);
    const invoice = await this.invoices.getInvoiceById(payload.invoiceRecordId);
    if (
      !invoice ||
      invoice.orderId !== input.internalOrderId ||
      invoice.status !== 'issued' ||
      !invoice.providerInvoiceId ||
      !invoice.issuedLineSnapshot
    ) {
      throw new OrderCancellationRefusedError(
        'CHANGE_NOT_OPEN',
        'The invoice this proposal corrects is no longer in a state that can be corrected.'
      );
    }

    // The proposal was built against the document that was latest THEN. A
    // correction issued since - by hand from the invoice panel, by a return or by
    // a discount - already changed it, and crediting every line again would credit
    // the same goods twice on a fiscal document (B-21).
    //
    // This proposal's OWN correction is not a supersession: a retry after the
    // correction was issued but the confirm did not land (a crash, a lost write),
    // or a second click that runs after the first committed, finds it here.
    // Counting it would withdraw the proposal and tell the operator that someone
    // else corrected the invoice, when their own click did; skipping it lets
    // `issueCorrection` replay the same-key result below.
    const correctionKey = spec.idempotencyKey(change.id);
    const records = await this.invoices.listInvoicesForOrders([input.internalOrderId]);
    const superseding = records.find(
      (record) =>
        record.id !== invoice.id &&
        record.idempotencyKey !== correctionKey &&
        record.status === 'issued' &&
        record.createdAt.getTime() > invoice.createdAt.getTime()
    );
    if (superseding) {
      await this.changes.abandon(change.id, 'correction-superseded');
      throw new OrderCancellationRefusedError(
        'CORRECTION_SUPERSEDED',
        `This invoice was already corrected after the proposal was made (${
          superseding.providerInvoiceNumber ?? superseding.id
        }), so the proposal was withdrawn. Review that document instead of issuing another credit.`
      );
    }

    // A retry after this proposal's own correction was issued replays that credit;
    // a cancellation since then must not refuse what was already done.
    const ownIssued = records.find(
      (record) => record.idempotencyKey === correctionKey && record.status === 'issued'
    );
    if (spec.refuseWhenSuperseded === true && ownIssued === undefined) {
      await this.assertNotSuperseded(change, invoice, input.internalOrderId, correctionKey);
    }

    // The credit already exists, so it is the answer: asking the provider again
    // would lean on its idempotency for a document OpenLinker already holds.
    let issued: InvoiceRecord;
    try {
      issued = ownIssued ?? await this.invoices.issueCorrection({
        connectionId: invoice.connectionId,
        orderId: invoice.orderId,
        originalProviderInvoiceId: invoice.providerInvoiceId,
        documentType: 'corrected',
        reason: payload.reason,
        lines: (payload.lines as unknown as ReadonlyArray<Record<string, unknown>>).map(spec.toCorrectionLine),
        idempotencyKey: correctionKey,
        originalDocument: buildOriginalDocumentFromIssuedRecord(invoice, invoice.issuedLineSnapshot),
      });
    } catch (error) {
      const classification = classifyInvoiceFailure(error);
      this.logger.warn(
        `order_cancel_correction_failed order=${input.internalOrderId} change=${change.id} code=${classification.failureCode}`
      );
      // The row stays open: the operator can retry, and the idempotency key keeps a
      // retry from issuing twice.
      throw new CancelCorrectionFailedError(classification.failureReason, classification.failureCode);
    }

    if (issued.status !== 'issued') {
      throw new OrderCancellationRefusedError(
        issued.isLeaseLive(new Date()) ? 'CORRECTION_IN_PROGRESS' : 'CORRECTION_NEEDS_RECONCILIATION',
        issued.isLeaseLive(new Date())
          ? 'The correction is already being issued by another attempt. Retry once it settles.'
          : 'An earlier attempt at this correction ended without knowing whether the provider created a document. It needs reconciling rather than retrying.'
      );
    }

    await this.settleConfirmedCorrection(change, input, issued);

    return {
      changeId: change.id,
      kind: change.kind,
      status: 'confirmed',
      invoiceRecordId: issued.id,
      invoiceStatus: issued.status,
      documentNumber: issued.providerInvoiceNumber,
      refundRecordId: null,
    };
  }

  /**
   * A discount correction proposed before a cancellation, or before another
   * correction of the same invoice, must not be issued afterwards: it would
   * correct the document a second time (B-31).
   */
  private async assertNotSuperseded(
    change: OrderChange,
    invoice: InvoiceRecord,
    internalOrderId: string,
    ownKey: string
  ): Promise<void> {
    const order = await this.orderRecords.getOrderRecord(internalOrderId);
    // Every record, not the newest: a later rejected correction would otherwise
    // hide an issued one beneath it and the proposal would correct twice.
    const records = await this.invoices.listInvoicesForOrders([internalOrderId]);
    const laterIssued = records.some(
      (record) =>
        record.id !== invoice.id &&
        record.idempotencyKey !== ownKey &&
        record.status === 'issued' &&
        record.createdAt.getTime() > invoice.createdAt.getTime()
    );
    if ((order !== null && order.cancelledAt !== null) || laterIssued) {
      // decline() only moves a `requested` row; abandon covers every open status.
      const declined = await this.changes.decline(change.id, 'correction-superseded');
      if (!declined) await this.changes.abandon(change.id);
      throw new OrderCancellationRefusedError(
        'CORRECTION_SUPERSEDED',
        'This discount correction was overtaken by a cancellation or a later correction of the same invoice and can no longer be issued.'
      );
    }
  }

  /** `pending | requested` may be confirmed; every other status says why not. */
  private assertOpenToConfirm(change: OrderChange, noun: string, expiredHint: string): void {
    switch (change.status) {
      case 'confirmed':
        throw new OrderCancellationRefusedError(
          'CHANGE_ALREADY_CONFIRMED',
          `This ${noun} was already confirmed.`
        );
      case 'expired':
        // OpenLinker retires a proposal it replaced or made moot by writing the
        // `expired` status WITH a machine reason; a timeout carries none. Only the
        // timeout is an expiry the operator can act on with the hint (E-47).
        if (typeof change.declinedReason === 'string') {
          throw new OrderCancellationRefusedError(
            'CHANGE_NOT_OPEN',
            `This ${noun} proposal was replaced or withdrawn and can no longer be confirmed.`
          );
        }
        throw new OrderCancellationRefusedError(
          'CHANGE_EXPIRED',
          `This ${noun} proposal expired. ${expiredHint}`
        );
      case 'declined':
      case 'canceled':
        throw new OrderCancellationRefusedError(
          'CHANGE_NOT_OPEN',
          `This ${noun} proposal is ${change.status} and can no longer be confirmed.`
        );
      case 'pending':
      case 'requested':
        break;
    }
  }

  /**
   * `order.discount_refund` (#3543): confirming means "the seller has refunded the
   * difference on the channel" (ADR-056: OpenLinker executes no refund). It writes
   * the `RefundRecord` through the ceiling-guarded `recordRefund`, under a key
   * derived from the change id so a retried confirm cannot record it twice, then
   * confirms the row. Payment stays "Paid" until exactly this point.
   */
  private async confirmDiscountRefund(
    change: OrderChange,
    input: ConfirmOrderChangeInput
  ): Promise<ConfirmOrderChangeResult> {
    this.assertOpenToConfirm(
      change,
      'refund',
      'Record the refund from the order page if you refunded the buyer.'
    );
    const payload = this.readDiscountRefundPayload(change);
    const idempotencyKey = `discount-refund:${change.id}`;

    let refundRecordId: string | null;
    try {
      const refund = await this.refunds.recordRefund({
        internalOrderId: input.internalOrderId,
        amount: payload.amount,
        currency: payload.currency,
        reason: payload.reason,
        note: payload.note,
        recordedAt: new Date(),
        idempotencyKey,
        executedBy: 'operator_out_of_band',
        acknowledgeAboveCeiling: input.acknowledgeAboveCeiling === true,
      });
      refundRecordId = refund.id;
    } catch (error) {
      if (!(error instanceof DuplicateRefundRecordException)) throw error;
      // An earlier attempt wrote the record and died before confirming the row.
      const existing = await this.refunds.getRefundsForOrder(input.internalOrderId);
      refundRecordId = existing.find((refund) => refund.idempotencyKey === idempotencyKey)?.id ?? null;
    }

    // The record write above is idempotent under `discount-refund:{changeId}`, so
    // losing the claim costs nothing; refusing stops a second concurrent confirm
    // from reporting a success it did not apply.
    await this.changes.confirm(change.id, input.actorUserId);
    if (!(await this.changes.claimApplied(change.id))) {
      throw new OrderCancellationRefusedError(
        'CHANGE_NOT_OPEN',
        'This refund proposal is no longer open.'
      );
    }

    return {
      changeId: change.id,
      kind: change.kind,
      status: 'confirmed',
      invoiceRecordId: null,
      invoiceStatus: null,
      documentNumber: null,
      refundRecordId,
    };
  }

  private readDiscountRefundPayload(change: OrderChange): DiscountRefundPayload {
    const raw = change.payload;
    if (!raw || typeof raw['amount'] !== 'string' || typeof raw['currency'] !== 'string') {
      throw new OrderCancellationRefusedError(
        'CHANGE_NOT_OPEN',
        'This refund proposal is unreadable and cannot be confirmed.'
      );
    }
    return {
      amount: raw['amount'],
      currency: raw['currency'],
      reason: 'other',
      note: typeof raw['note'] === 'string' ? raw['note'] : null,
    };
  }

  /**
   * Record the proposal as confirmed now that its correction is issued, and act on
   * what the guarded writes answer rather than assuming they landed.
   *
   * Losing `confirm` to a PEER confirming the same proposal is success: the
   * correction is keyed on the change id, so both clicks name one document.
   * Losing it to anything else (the row was abandoned or expired meanwhile) is
   * not, and reporting `confirmed` there would describe a row that says
   * otherwise. The document already exists either way, so the refusal names it.
   */
  private async settleConfirmedCorrection(
    change: OrderChange,
    input: ConfirmOrderChangeInput,
    issued: InvoiceRecord
  ): Promise<void> {
    const confirmed = await this.changes.confirm(change.id, input.actorUserId);
    if (!confirmed) {
      const current = await this.changes.findById(change.id);
      if (current?.status !== 'confirmed') {
        this.logger.warn(
          `order_cancel_correction_unconfirmed order=${input.internalOrderId} change=${change.id} status=${current?.status ?? 'missing'} invoice=${issued.id}`
        );
        throw new OrderCancellationRefusedError(
          'CHANGE_NOT_OPEN',
          `The correction was issued (${
            issued.providerInvoiceNumber ?? issued.id
          }), but this proposal was closed while it was being issued, so it is not recorded as confirmed. Review that document rather than issuing another credit.`
        );
      }
    }
    // A false claim means a peer already marked it applied - the state this call
    // wanted - so it is reported, not raised.
    if (!(await this.changes.claimApplied(change.id))) {
      this.logger.debug(
        `Correction proposal ${change.id} on order ${input.internalOrderId} was already marked applied by a peer`
      );
    }
  }

  private readCorrectionPayload(change: OrderChange): OrderCancelCorrectionPayload {
    const raw = change.payload;
    const lines = raw && Array.isArray(raw['lines']) ? (raw['lines'] as unknown[]) : null;
    if (
      !raw ||
      typeof raw['invoiceRecordId'] !== 'string' ||
      typeof raw['reason'] !== 'string' ||
      !lines
    ) {
      throw new OrderCancellationRefusedError(
        'CHANGE_NOT_OPEN',
        'This correction proposal is unreadable and cannot be confirmed.'
      );
    }
    return raw as unknown as OrderCancelCorrectionPayload;
  }

  private emptyResult(
    status: 'pending',
    changeId: string,
    participants: readonly CancelParticipantOutcome[],
    voidedShipmentIds: readonly string[]
  ): CancelOrderResult {
    return {
      status,
      changeId,
      cancelledAt: null,
      participants,
      otherParticipantsRelayFailed: false,
      voidedShipmentIds,
      cancelledWorkIds: [],
      stockRestoreEnqueued: false,
      correctionProposal: null,
      correctionUnavailableReason: null,
    };
  }
}
