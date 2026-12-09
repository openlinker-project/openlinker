/**
 * Order progress line (#4286)
 *
 * Six steps from placed to delivered, read from facts the page already holds.
 * A step is `done`, `current` (the first one not done) or `todo`. Nothing here
 * decides anything: it only shows how far the order has got.
 *
 * @module apps/web/src/features/orders/components
 */
import type { CSSProperties, ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import { TimeDisplay } from '@openlinker/ui';

export interface OrderProgressInput {
  placedAt: string | null;
  paid: boolean;
  syncedCount: number;
  syncTotal: number;
  packedAt: string | null;
  dispatched: boolean;
  delivered: boolean;
}

type StepState = 'done' | 'current' | 'todo';

export function OrderProgressLine({ input }: { input: OrderProgressInput }): ReactElement {
  const copy = useMessages('orders').orderDetailPage.progress;
  const sent = input.syncTotal > 0 && input.syncedCount === input.syncTotal;
  const done = [
    input.placedAt !== null,
    input.paid,
    sent,
    input.packedAt !== null,
    input.dispatched || input.delivered,
    input.delivered,
  ];
  // The current step is the one after the last step that is done, so an order that skips a step
  // (cash on delivery is paid at the door) does not park the marker on a step later ones have passed.
  const current = done.lastIndexOf(true) + 1;
  const stateOf = (i: number): StepState =>
    done[i] ? 'done' : i === current ? 'current' : 'todo';
  const steps: Array<{ key: string; label: string; detail: ReactElement | string | null }> = [
    {
      key: 'placed',
      label: copy.placed,
      detail: input.placedAt ? (
        <TimeDisplay iso={input.placedAt} format="datetime" className="tabular" />
      ) : null,
    },
    { key: 'paid', label: copy.paid, detail: null },
    {
      key: 'sent',
      label: copy.sent,
      detail:
        input.syncTotal > 0
          ? interpolate(copy.sentCount, { done: input.syncedCount, total: input.syncTotal })
          : null,
    },
    {
      key: 'packed',
      label: copy.packed,
      detail: input.packedAt ? (
        <TimeDisplay iso={input.packedAt} format="datetime" className="tabular" />
      ) : null,
    },
    { key: 'shipped', label: copy.shipped, detail: null },
    { key: 'delivered', label: copy.delivered, detail: null },
  ];
  // #4526 - the rail fills to the current step; each dot sits at an even share of the width,
  // so the fill and the dots agree whatever the labels' lengths.
  const last = steps.length - 1;
  const reached = Math.min(current, last);
  const railStyle = { '--order-progress-fill': reached / last } as CSSProperties;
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
