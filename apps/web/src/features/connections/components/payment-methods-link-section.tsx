/**
 * PaymentMethodsLinkSection (#3775)
 *
 * What a connection's payments mean is set on Orders > Payment kinds, for every
 * channel at once. This section only says so and links there, filtered to this
 * connection.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { useMessages } from '../../../shared/i18n';

export function PaymentMethodsLinkSection({ connectionId }: { connectionId: string }): ReactElement {
  const copy = useMessages('connections').paymentKinds;
  return (
    <section className="rate-limit-section" data-testid="payment-methods-link-section">
      <p className="text-muted">{copy.linkBody}</p>
      <Link
        className="button button--secondary button--sm"
        to={`/orders/payments?connectionId=${encodeURIComponent(connectionId)}`}
      >
        {copy.linkAction}
      </Link>
    </section>
  );
}
