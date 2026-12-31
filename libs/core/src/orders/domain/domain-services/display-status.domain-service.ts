/**
 * Display Status Rule (#4661)
 *
 * The single rule behind the status an operator sees on an order and on a
 * shipment. Pure: facts and a clock in, `{ kind, reason }` out.
 *
 * **SQL twin:** `display-status.sql.ts` computes the KIND for filters, counters
 * and sorting. The two are held together by `DISPLAY_STATUS_FIXTURES`, which the
 * unit spec and the Postgres int-spec both run. Change them together.
 *
 * @module libs/core/src/orders/domain/domain-services
 */
import type { OrderRecord } from '../entities/order-record.entity';
import type { RefundSummary } from '../types/refund-record.types';
import { deriveOrderRefundState } from '../types/refund-state.types';
import type {
  DisplayStatus,
  DisplayStatusKind,
  DisplayStatusReason,
  DoNotSendReason,
  OrderDisplayFacts,
  OrderParcelContext,
  OrderStopReason,
  ParcelFacts,
} from '../types/display-status.types';

const DAY_MS = 86_400_000;
/** From this many whole days without a payment the operator is asked to act. */
const UNPAID_OVERDUE_DAYS = 3;

/** Between boxes of one order the worst news speaks for the order. */
const BOX_PRECEDENCE: readonly DisplayStatusKind[] = ['bad', 'hold', 'todo', 'sent', 'done', 'off'];

const status = (kind: DisplayStatusKind, reason: DisplayStatusReason): DisplayStatus => ({
  kind,
  reason,
});

const isMoving = (parcel: ParcelFacts): boolean =>
  parcel.status === 'dispatched' || parcel.status === 'in-transit';
const hasNotLeft = (parcel: ParcelFacts): boolean =>
  parcel.exception !== 'returned' &&
  (parcel.status === 'draft' || parcel.status === 'generated' || parcel.status === 'failed');

/**
 * What an order tells the parcel rule. The payment is read raw: an unknown one
 * and cash on delivery do not stop a parcel, and neither does a partial refund.
 */
export function readOrderParcelContext(
  order: OrderRecord,
  refunds: RefundSummary | null
): OrderParcelContext {
  return { stop: orderStop(order, refunds), deliverBy: order.deliverBy };
}

function orderStop(order: OrderRecord, refunds: RefundSummary | null): OrderStopReason | null {
  if (order.isCancelled) return 'cancelled';
  if (
    order.paymentStatus === 'refunded' ||
    deriveOrderRefundState(order, refunds).state === 'full'
  ) {
    return 'refunded';
  }
  // Read from the hold itself: a bought label hides it from the lifecycle phase.
  if (order.activeHoldReason !== null) return 'held';
  return order.paymentStatus === 'awaiting' ? 'unpaid' : null;
}

/** An order never stops a return label: a refunded order is what a return is for. */
const stopFor = (parcel: ParcelFacts, stop: OrderStopReason | null): OrderStopReason | null =>
  parcel.direction === 'return' ? null : stop;

/**
 * Why this parcel must not be handed over, or `null`. Only a parcel that has not
 * left can be stopped; for one already on its way the status reason says it.
 */
export function resolveDoNotSend(
  parcel: ParcelFacts,
  orderStop: OrderStopReason | null
): DoNotSendReason | null {
  if (!hasNotLeft(parcel)) return null;
  const stop = stopFor(parcel, orderStop);
  return stop !== 'cancelled' && parcel.superseded ? 'superseded' : stop;
}

/** The status of one shipment, first match wins. */
export function readParcelDisplayStatus(
  parcel: ParcelFacts,
  order: OrderParcelContext,
  now: Date
): DisplayStatus {
  const stop = stopFor(parcel, order.stop);

  if (parcel.direction === 'return' && parcel.status !== 'failed' && parcel.status !== 'cancelled') {
    if (parcel.status === 'delivered') return status('done', 'delivered');
    return isMoving(parcel)
      ? status('sent', 'return-in-transit')
      : status('todo', 'return-label-ready');
  }

  if (parcel.exception === 'returned') {
    if (stop === 'cancelled') return status('off', 'sent-back-stopped');
    return status('bad', stop === 'refunded' ? 'sent-back-stopped' : 'sent-back');
  }
  if (isMoving(parcel)) {
    if (stop === 'cancelled') return status('off', 'cancelled-in-transit');
    if (stop === 'refunded') return status('bad', 'refunded-in-transit');
  }
  if (parcel.exception === 'delivery-problem') return status('bad', 'delivery-problem');
  if (isMoving(parcel) && order.deliverBy !== null && order.deliverBy < now) {
    return status('bad', 'past-deadline');
  }

  const doNotSend = resolveDoNotSend(parcel, stop);
  const halt = doNotSend && stopped(doNotSend, parcel.status === 'generated');
  // A label that may exist and be billed is checked before the hold is lifted.
  const inDoubt = parcel.status === 'failed' && parcel.labelInDoubt;
  if (halt && !(inDoubt && halt.kind === 'hold')) return halt;

  switch (parcel.status) {
    case 'draft':
      return status('todo', 'no-label');
    case 'generated':
      return status('todo', 'label-ready');
    case 'dispatched':
      return status('sent', 'handed-over');
    case 'in-transit':
      return status('sent', 'in-transit');
    case 'delivered':
      return status('done', 'delivered');
    case 'cancelled':
      return status('off', 'cancelled');
    case 'failed':
      return status('bad', refusalReason(parcel));
    default: {
      const exhaustive: never = parcel.status;
      return exhaustive;
    }
  }
}

function stopped(reason: DoNotSendReason, hasLabel: boolean): DisplayStatus {
  switch (reason) {
    case 'cancelled':
      return status('off', hasLabel ? 'cancelled-with-label' : 'cancelled');
    case 'superseded':
      return status('off', 'superseded');
    case 'refunded':
      return status('hold', hasLabel ? 'refunded-with-label' : 'refunded');
    case 'held':
      return status('hold', hasLabel ? 'held-with-label' : 'held');
    case 'unpaid':
      return status('hold', 'unpaid');
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
}

function refusalReason(parcel: ParcelFacts): DisplayStatusReason {
  if (parcel.labelInDoubt) return 'label-in-doubt';
  if (!parcel.errorMessage) return 'label-refused-no-text';
  // The label form has no recipient fields: a wrong phone or address is fixed on the order.
  return parcel.errorMessage.startsWith('receiver.') ? 'label-refused-recipient' : 'label-refused';
}

export interface OrderParcelReading {
  readonly parcelId: string;
  readonly display: DisplayStatus;
  readonly hasLeft: boolean;
  readonly hasLabel: boolean;
  readonly cancelled: boolean;
}

/**
 * The parcel that speaks for the order, or `null` when there is none.
 *
 * Outbound labels no replacement took over from. The first box holds every
 * label but the second parcels; each second parcel is a box of its own. Its
 * replacement stands for it: a replaced label was cancelled at the carrier or is
 * superseded, so dropping it can never drop a parcel that is on its way.
 * Inside a box: the newest live label, else the newest not cancelled, else the
 * newest cancelled one.
 */
export function readOrderParcel(
  parcels: readonly ParcelFacts[],
  order: OrderParcelContext,
  now: Date
): OrderParcelReading | null {
  const outbound = parcels.filter((p) => p.direction === 'outbound' && !p.superseded);
  const replaced = new Set(
    outbound.filter((p) => p.secondParcel).map((p) => p.replacesShipmentId)
  );
  const boxes = [
    outbound.filter((p) => !p.secondParcel),
    ...outbound.filter((p) => p.secondParcel && !replaced.has(p.id)).map((p) => [p]),
  ].filter((box) => box.length > 0);

  const readings = boxes.map((box) => {
    const parcel = [...box].sort(speaksFirst)[0];
    return {
      parcelId: parcel.id,
      display: readParcelDisplayStatus(parcel, order, now),
      hasLeft: !hasNotLeft(parcel) && parcel.status !== 'cancelled',
      hasLabel: parcel.status === 'generated',
      cancelled: parcel.status === 'cancelled',
    };
  });
  return (
    readings.sort(
      (a, b) =>
        BOX_PRECEDENCE.indexOf(a.display.kind) - BOX_PRECEDENCE.indexOf(b.display.kind) ||
        // Of two cancelled boxes, the one that still asks for something.
        Number(a.display.reason === 'cancelled') - Number(b.display.reason === 'cancelled')
    )[0] ?? null
  );
}

function speaksFirst(a: ParcelFacts, b: ParcelFacts): number {
  return (
    liveness(a) - liveness(b) ||
    b.createdAt.getTime() - a.createdAt.getTime() ||
    (a.id < b.id ? 1 : -1)
  );
}

function liveness(parcel: ParcelFacts): number {
  if (parcel.status === 'cancelled') return 2;
  return parcel.status === 'delivered' || parcel.status === 'failed' ? 1 : 0;
}

/**
 * The status of one order, first match wins.
 *
 * `parcel` is `undefined` when the shipments could not be read - never `null`,
 * which means the order has no parcel and invites a new label.
 */
export function deriveOrderDisplayStatus(
  order: OrderDisplayFacts,
  parcel: OrderParcelReading | null | undefined,
  now: Date
): DisplayStatus {
  if (order.stop === 'cancelled') {
    return status(
      'off',
      parcel && parcel.display.kind === 'off' ? parcel.display.reason : 'cancelled'
    );
  }
  if (order.recordStatus === 'source_deleted') return status('bad', 'product-deleted');
  if (order.recordStatus === 'awaiting_mapping') return status('bad', 'product-unmatched');
  if (parcel?.display.kind === 'bad') return parcel.display;
  if (order.copyFailed) {
    return status('bad', parcel?.hasLeft ? 'copy-failed-sent' : 'copy-failed');
  }
  if (parcel?.hasLeft) return parcel.display;
  if (order.stop === 'unpaid' && isUnpaidOverdue(order.placedAt, now)) {
    return status('hold', 'unpaid-overdue');
  }
  if (order.stop !== null) return stopped(order.stop, parcel?.hasLabel ?? false);
  if (order.fulfillmentBlockReason !== null) {
    return status('hold', routingReason(order.fulfillmentBlockReason));
  }
  if (order.amending) return status('hold', 'amending');
  if (parcel === undefined && order.fulfillmentState === 'delivered') {
    return status('done', 'delivered');
  }
  if (parcel === undefined && order.fulfillmentState === 'dispatched') {
    return status('sent', 'parcel-unread');
  }
  return status('todo', todoReason(order, parcel ?? null));
}

function isUnpaidOverdue(placedAt: Date | null, now: Date): boolean {
  return placedAt !== null && now.getTime() - placedAt.getTime() >= UNPAID_OVERDUE_DAYS * DAY_MS;
}

function routingReason(
  reason: NonNullable<OrderDisplayFacts['fulfillmentBlockReason']>
): DisplayStatusReason {
  switch (reason) {
    case 'routing-no-shipping-address':
    case 'routing-refused':
    case 'routing-failed':
      return reason;
    default:
      return 'routing-other';
  }
}

function todoReason(
  order: OrderDisplayFacts,
  parcel: OrderParcelReading | null
): DisplayStatusReason {
  if (order.channelShips) return 'channel-ships';
  if (parcel?.cancelled) return 'label-cancelled';
  if (order.packStage === 'packed') {
    return parcel?.hasLabel ? 'packed-label-ready' : 'packed-no-label';
  }
  return order.packStage ?? (parcel?.hasLabel ? 'label-ready' : 'no-label');
}
