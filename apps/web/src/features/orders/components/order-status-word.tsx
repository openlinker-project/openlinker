/**
 * Order Status Word (#4562)
 *
 * The orders-list Status cell: one word (see `deriveOrderStatusWord`) that
 * opens a "Status details" popover with the remaining badges and, for a failed
 * sync, the retry action next to the reason it would fix. The caller renders
 * the details already stripped of the headline badge, so the word is never
 * said twice.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement, ReactNode, SyntheticEvent } from 'react';
import { Popover, PopoverContent, PopoverTrigger, StatusBadge } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { OrderStatusWord as OrderStatusWordValue } from '../lib/order-status-word';

export interface OrderStatusWordProps {
  word: OrderStatusWordValue;
  details: ReactNode;
  /** The retry button, only for a row that can be retried. */
  retry?: ReactNode;
}

// The content renders in a portal, yet React events still bubble through the
// React tree to the row, whose click opens the order peek.
const stopRowActivation = (event: SyntheticEvent): void => {
  event.stopPropagation();
};

export function OrderStatusWord({ word, details, retry }: OrderStatusWordProps): ReactElement {
  const copy = useMessages('orders').listPage.statusWord;
  return (
    <Popover dismissOnViewportChange>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="order-status-word"
          aria-label={interpolate(copy.triggerAria, { label: word.label })}
        >
          <StatusBadge tone={word.tone} withDot compact>
            {word.label}
          </StatusBadge>
          <span className="order-status-word__caret" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        animated
        align="start"
        className="order-status-pop"
        onClick={stopRowActivation}
        onPointerDown={stopRowActivation}
        onKeyDown={stopRowActivation}
      >
        <span className="order-status-pop__title">{copy.detailsTitle}</span>
        <div className="order-status-pop__badges">{details}</div>
        {retry ? (
          <div className="order-status-pop__actions">
            {retry}
            <span className="order-status-pop__hint">{copy.retryHint}</span>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
