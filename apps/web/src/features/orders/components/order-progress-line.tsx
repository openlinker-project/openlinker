/**
 * Order progress line (#4286, #4542)
 *
 * Placed to delivered, read from facts the page already holds. The steps are the
 * ones that apply to THIS order: an order with no destination shop has no "sent
 * to shops" step, a source that reports no payment has no "paid" step, and cash
 * on delivery is paid last. A step that does not apply is left out rather than
 * drawn empty, because an empty dot reads as unfinished work.
 *
 * A step is `done`, `current` (the first one not done) or `todo`. Nothing here
 * decides anything: it only shows how far the order has got.
 *
 * @module apps/web/src/features/orders/components
 */
import type { CSSProperties, ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import { TimeDisplay } from '@openlinker/ui';
import type { PaymentMethod, PaymentStatus } from '../api/order-snapshot.schema';

export interface OrderProgressInput {
  placedAt: string | null;
  /** Undefined when the source reports none: the paid step is then left out. */
  paymentStatus: PaymentStatus | undefined;
  paymentMethod: PaymentMethod | undefined;
  syncedCount: number;
  /** Destinations owed a copy. 0 (routed order, no destination shop) leaves the step out. */
  syncTotal: number;
  packedAt: string | null;
  /** Statuses of the order's OUTBOUND shipments; a return parcel never moves this line. */
  shipmentStatuses: readonly string[];
  /** The buyer collects the parcel at a pickup point or locker. */
  toPickupPoint: boolean;
}

type StepState = 'done' | 'current' | 'todo';

interface Step {
  key: string;
  label: string;
  done: boolean;
  detail: ReactElement | string | null;
  /** Cash on delivery: no fact ever completes it, so the marker must not wait on it. */
  neverCurrent?: boolean;
}

const IN_FLIGHT = new Set(['dispatched', 'in-transit']);

export function OrderProgressLine({ input }: { input: OrderProgressInput }): ReactElement {
  const copy = useMessages('orders').orderDetailPage.progress;
  const ships = input.shipmentStatuses;
  // A label alone is not a shipment: the parcel has not left yet.
  const inProgress = ships.some((s) => s === 'generated' || IN_FLIGHT.has(s));
  const shipped = ships.some((s) => IN_FLIGHT.has(s) || s === 'delivered');
  // An in-progress parcel outranks a delivered sibling (#2727).
  const delivered = ships.includes('delivered') && !inProgress;
  const labelOnly = !shipped && ships.includes('generated');
  const cod = input.paymentStatus === 'cod' || input.paymentMethod === 'cash_on_delivery';
  const dateOf = (iso: string): ReactElement => <TimeDisplay iso={iso} format="datetime" className="tabular" />;

  const steps: Step[] = [
    { key: 'placed', label: copy.placed, done: input.placedAt !== null, detail: input.placedAt ? dateOf(input.placedAt) : null },
  ];
  if (!cod && input.paymentStatus !== undefined) {
    steps.push({
      key: 'paid',
      label: copy.paid,
      done: input.paymentStatus === 'paid',
      detail: input.paymentStatus === 'awaiting' ? copy.awaitingPayment : null,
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
  steps.push({ key: 'shipped', label: copy.shipped, done: shipped, detail: labelOnly ? copy.labelReady : null });
  steps.push({ key: 'delivered', label: input.toPickupPoint ? copy.pickedUp : copy.delivered, done: delivered, detail: null });
  if (cod) {
    steps.push({ key: 'paid', label: copy.paidOnDelivery, done: input.paymentStatus === 'paid', detail: copy.cashOnDelivery, neverCurrent: true });
  }

  const current = steps.findIndex((s) => !s.done && !s.neverCurrent);
  const stateOf = (i: number): StepState => (steps[i].done ? 'done' : i === current ? 'current' : 'todo');
  // #4526 - the rail fills to the current step, so it never runs under a step that is not done.
  // Each dot sits at an even share of the width, so the fill and the dots agree whatever the labels' lengths.
  const last = steps.length - 1;
  const reached = current === -1 ? steps.map((s) => s.done).lastIndexOf(true) : current;
  const railStyle = { '--order-progress-fill': Math.max(reached, 0) / last } as CSSProperties;
  return (
    <ol className="order-progress" aria-label={copy.label} style={railStyle}>
      {steps.map((step, i) => (
        <li
          key={step.key}
          className={`order-progress__step order-progress__step--${stateOf(i)}`}
          aria-current={stateOf(i) === 'current' ? 'step' : undefined}
          style={{ '--order-progress-at': i / last, '--order-progress-i': i } as CSSProperties}
        >
          <span className="order-progress__dot" aria-hidden="true">
            {stateOf(i) === 'done' ? '✓' : ''}
          </span>
          <span className="order-progress__label">{step.label}</span>
          {step.detail ? <span className="order-progress__detail">{step.detail}</span> : null}
        </li>
      ))}
    </ol>
  );
}
