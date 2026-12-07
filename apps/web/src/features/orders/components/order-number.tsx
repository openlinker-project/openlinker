/**
 * OrderNumber - the order's number as a person reads it (#4340)
 *
 * One rendering for every surface that names an order outside the orders
 * list's own cell: monospace, the source's number shortened in the middle
 * (`formatOrderRef`, so a UUID keeps both ends) and the full value on hover.
 * The internal `ol_order_...` id is shown only when the source gave no
 * number; it is shortened by the shared id rule instead.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { shortenId } from '../../../shared/ui/entity-label';
import { formatOrderRef } from './order-identity-cell';

/** The display form: middle-shortened source number, or the shortened internal id. */
export function formatOrderNumber(value: string): string {
  return value.startsWith('ol_') ? shortenId(value) : formatOrderRef(value);
}

export interface OrderNumberProps {
  /** The source's order number, or the internal id when the source gave none. */
  readonly value: string;
  /** Renders the number as a link (e.g. to the order page for staff). */
  readonly to?: string;
  readonly className?: string;
}

export function OrderNumber({ value, to, className }: OrderNumberProps): ReactElement {
  const code = (
    <code className={to === undefined ? className : undefined} title={value}>
      {formatOrderNumber(value)}
    </code>
  );
  return to === undefined ? (
    code
  ) : (
    <Link to={to} className={className} title={value}>
      {code}
    </Link>
  );
}
