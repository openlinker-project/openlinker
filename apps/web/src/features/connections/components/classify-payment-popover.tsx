/**
 * ClassifyPaymentPopover (#3775)
 *
 * "What does this payment mean?" opened from wherever the question comes up:
 * an order whose payment OpenLinker did not recognise, or a payment on the
 * Payment kinds page the operator already answered. The trigger is the
 * caller's, so the same question can hang off a button or a quiet link.
 *
 * @module features/connections/components
 */
import { useState, type ReactElement } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import type { MappablePaymentMethod } from '../lib/payment-method-map';
import { useClassifyPayment } from '../hooks/use-classify-payment';
import { PaymentKindChoices } from './payment-kind-choices';

export interface ClassifyPaymentPopoverProps {
  connectionId: string;
  connectionName: string;
  sourcePaymentMethod: string;
  /** What the operator sees the payment called. */
  name: string;
  /** The operator's current answer, if any. */
  current: MappablePaymentMethod | null;
  /** Orders still waiting on it; omitted when the caller does not know. */
  waitingCount?: number;
  /** Must be a single element that accepts a ref (Radix `asChild`). */
  trigger: ReactElement;
  disabled?: boolean;
}

export function ClassifyPaymentPopover({
  connectionId,
  connectionName,
  sourcePaymentMethod,
  name,
  current,
  waitingCount,
  trigger,
  disabled = false,
}: ClassifyPaymentPopoverProps): ReactElement {
  const copy = useMessages('connections').paymentKinds;
  const plural = usePlural();
  const [open, setOpen] = useState(false);
  const { classify, isPending } = useClassifyPayment();

  const pick = (method: MappablePaymentMethod | null): void => {
    classify({ connectionId, connectionName, sourcePaymentMethod, name, method, previous: current });
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        {trigger}
      </PopoverTrigger>
      <PopoverContent align="end" className="classify-payment-pop">
        <p className="classify-payment-pop__title">
          {interpolate(copy.popoverTitle, { name, channel: connectionName })}
        </p>
        <PaymentKindChoices compact value={current} disabled={isPending} onPick={pick} />
        {waitingCount !== undefined && waitingCount > 0 ? (
          <p className="classify-payment-pop__note">
            {plural(waitingCount, copy.orderNote, { channel: connectionName })}
          </p>
        ) : null}
        {current !== null ? (
          <button
            type="button"
            className="link-button classify-payment-pop__remove"
            disabled={isPending}
            onClick={() => {
              pick(null);
            }}
          >
            {copy.remove}
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
