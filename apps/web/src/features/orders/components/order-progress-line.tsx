/**
 * Order progress line (#4286, #4542)
 *
 * Placed to delivered, read from facts the page already holds. The steps are the
 * ones that apply to THIS order: an order with no destination shop has no "sent
 * to shops" step, a source that reports no payment has no "paid" step, and cash
 * on delivery is paid at the door, so it joins the last step ("delivered and
 * paid") instead of standing second. A step that does not apply is left out
 * rather than drawn empty, because an empty dot reads as unfinished work.
 *
 * A step is `done`, `current` (the first one not done), `todo`, or `stopped` (the
 * end of a cancelled order). Nothing here decides anything: it only shows how far
 * the order has got.
 *
 * @module apps/web/src/features/orders/components
 */
import type { CSSProperties, ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import { formatAmount } from '../../../shared/format/format-amount';
import { TimeDisplay } from '@openlinker/ui';
import type { PaymentMethod, PaymentStatus } from '../api/order-snapshot.schema';

export interface OrderProgressInput {
  placedAt: string | null;
  /** Undefined when the source reports none: the paid step is then left out. */
  paymentStatus: PaymentStatus | undefined;
  paymentMethod: PaymentMethod | undefined;
  /** What the courier collects on a cash-on-delivery order, when the source says. */
  codToCollect: { amount: string; currency: string } | null;
  syncedCount: number;
  /** Destinations owed a copy. 0 (routed order, no destination shop) leaves the step out. */
  syncTotal: number;
  packedAt: string | null;
  /** Statuses of the order's OUTBOUND shipments; a return parcel never moves this line. */
  shipmentStatuses: readonly string[];
  /** The buyer collects the parcel at a pickup point or locker. */
  toPickupPoint: boolean;
  /** Cancelled in OpenLinker or at the source: the line ends where the order stopped. */
  cancelled: boolean;
  /** An operator hold is in place: said on the step the order waits at. */
  held: boolean;
}

type StepState = 'done' | 'current' | 'todo' | 'stopped';

interface Step {
  key: string;
  label: string;
  done: boolean;
  detail: ReactElement | string | null;
}

const IN_FLIGHT = new Set(['dispatched', 'in-transit']);
const NOT_A_PARCEL = new Set(['draft', 'failed', 'cancelled']);

export function OrderProgressLine({ input }: { input: OrderProgressInput }): ReactElement {
  const copy = useMessages('orders').orderDetailPage.progress;
  const dateOf = (iso: string): ReactElement => <TimeDisplay iso={iso} format="datetime" className="tabular" />;

  // A failed or cancelled label is not a parcel; a draft has not been bought yet.
  const parcels = input.shipmentStatuses.filter((s) => !NOT_A_PARCEL.has(s));
  const deliveredCount = parcels.filter((s) => s === 'delivered').length;
  const shipped = parcels.some((s) => IN_FLIGHT.has(s) || s === 'delivered');
  // Every parcel must arrive: one on its way outranks a delivered sibling (#2727).
  const delivered = parcels.length > 0 && deliveredCount === parcels.length;
  const labelOnly = !shipped && parcels.includes('generated');
  const labelFailed = parcels.length === 0 && input.shipmentStatuses.includes('failed');
  // A refund outranks the COD join: the Paid step must stay to say "Refunded".
  const cod = input.paymentStatus !== 'refunded'
    && (input.paymentStatus === 'cod' || input.paymentMethod === 'cash_on_delivery');

  const steps: Step[] = [
    { key: 'placed', label: copy.placed, done: input.placedAt !== null, detail: input.placedAt ? dateOf(input.placedAt) : null },
  ];
  if (!cod && input.paymentStatus !== undefined) {
    const paid = input.paymentStatus === 'paid' || input.paymentStatus === 'refunded';
    steps.push({
      key: 'paid',
      label: copy.paid,
      done: paid,
      detail: input.paymentStatus === 'awaiting' ? copy.awaitingPayment : input.paymentStatus === 'refunded' ? copy.refunded : null,
    });
  }
  if (input.syncTotal > 0) {
    steps.push({
      key: 'sent',
      label: copy.sent,
      done: input.syncedCount === input.syncTotal,
      detail: interpolate(copy.sentCount, { done: input.syncedCount, total: input.syncTotal }),
    });
  }
  // A parcel that has left was packed, whether or not anyone used the pack bench.
  steps.push({
    key: 'packed',
    label: copy.packed,
    done: input.packedAt !== null || shipped,
    detail: input.packedAt ? dateOf(input.packedAt) : shipped ? copy.packedOutsideBench : null,
  });
  steps.push({
    key: 'shipped',
    label: copy.shipped,
    done: shipped,
    detail: labelOnly ? copy.labelReady : labelFailed ? copy.labelFailed : null,
  });
  const lastLabel = cod
    ? input.toPickupPoint ? copy.pickedUpAndPaid : copy.deliveredAndPaid
    : input.toPickupPoint ? copy.pickedUp : copy.delivered;
  const codDetail = input.codToCollect
    ? interpolate(copy.cashOnDeliveryAmount, { amount: formatAmount(Number(input.codToCollect.amount), input.codToCollect.currency) })
    : copy.cashOnDelivery;
  const partial = deliveredCount > 0 && !delivered
    ? interpolate(copy.deliveredCount, { done: deliveredCount, total: parcels.length })
    : null;
  steps.push({ key: 'delivered', label: lastLabel, done: delivered, detail: partial ?? (cod ? codDetail : null) });

  const lastDone = steps.map((s) => s.done).lastIndexOf(true);
  let shown = steps;
  let current = steps.findIndex((s) => !s.done);
  if (input.cancelled) {
    // The order stopped: keep what happened, end on "cancelled", mark nothing current.
    shown = [...steps.slice(0, lastDone + 1), { key: 'cancelled', label: copy.cancelled, done: false, detail: null }];
    current = -1;
  } else if (input.held && current !== -1) {
    shown = steps.map((s, i) => (i === current ? { ...s, detail: copy.onHold } : s));
  }
  const stopped = input.cancelled ? shown.length - 1 : -1;
  const stateOf = (i: number): StepState =>
    i === stopped ? 'stopped' : shown[i].done ? 'done' : i === current ? 'current' : 'todo';
  // #4526 - the rail fills to the current step (or the last done one), so it never runs
  // under a step that is not done. Each dot sits at an even share of the width.
  const last = Math.max(shown.length - 1, 1);
  const reached = current === -1 ? lastDone : current;
  const railStyle = { '--order-progress-fill': Math.max(reached, 0) / last } as CSSProperties;
  return (
    <ol className="order-progress" aria-label={copy.label} style={railStyle}>
      {shown.map((step, i) => (
        <li
          key={step.key}
          className={`order-progress__step order-progress__step--${stateOf(i)}`}
          aria-current={stateOf(i) === 'current' ? 'step' : undefined}
          style={{ '--order-progress-at': i / last, '--order-progress-i': i } as CSSProperties}
        >
          <span className="order-progress__dot" aria-hidden="true">
            {stateOf(i) === 'done' ? '✓' : stateOf(i) === 'stopped' ? '✕' : ''}
          </span>
          <span className="order-progress__label">{step.label}</span>
          {step.detail ? <span className="order-progress__detail">{step.detail}</span> : null}
        </li>
      ))}
    </ol>
  );
}
