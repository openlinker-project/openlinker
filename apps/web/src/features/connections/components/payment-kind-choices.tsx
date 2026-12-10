/**
 * PaymentKindChoices (#3775)
 *
 * The three answers to "what does this payment mean", each saying what it
 * changes (cash on delivery on the label, the invoice payment form). One
 * component for the Payment kinds page and the order detail popover, so the
 * two never word the same choice differently.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import {
  MAPPABLE_PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL_KEY,
  type MappablePaymentMethod,
} from '../lib/payment-method-map';

export interface PaymentKindChoicesProps {
  value?: MappablePaymentMethod | null;
  onPick: (method: MappablePaymentMethod) => void;
  disabled?: boolean;
  /** One column, for a popover. */
  compact?: boolean;
}

export function PaymentKindChoices({
  value = null,
  onPick,
  disabled = false,
  compact = false,
}: PaymentKindChoicesProps): ReactElement {
  const copy = useMessages('connections').paymentKinds;
  const labels = useMessages('orders').paymentMethod;
  return (
    <div
      className={['payment-kind-choices', compact ? 'payment-kind-choices--compact' : ''].filter(Boolean).join(' ')}
      role="group"
      aria-label={copy.pageTitle}
    >
      {MAPPABLE_PAYMENT_METHODS.map((method) => (
        <button
          key={method}
          type="button"
          className="payment-kind-choice"
          aria-pressed={value === method}
          disabled={disabled}
          onClick={() => {
            onPick(method);
          }}
        >
          <span className="payment-kind-choice__label">{labels[PAYMENT_METHOD_LABEL_KEY[method]]}</span>
          <span className="payment-kind-choice__effect">{copy.kinds[method].effect}</span>
        </button>
      ))}
    </div>
  );
}
