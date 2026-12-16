/**
 * Orders list money and time cells.
 *
 * `OrderAmount` - the order total carries the payment state itself: unpaid is
 * yellow, cash on delivery violet, everything else neutral. Colour never says it
 * alone: the button's accessible name and the hover panel's title state the
 * payment status, and the panel lists only the facts the snapshot carries.
 *
 * `OrderPlacedTime` - when the buyer placed the order, as relative time; the
 * hover panel gives the exact placed and received-in-OpenLinker instants.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement, ReactNode, SyntheticEvent } from 'react';
import { EmptyValue, PopoverOnHover, TimeDisplay } from '@openlinker/ui';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { ParsedOrderSnapshot } from '../api/order-snapshot.schema';
import { paymentMethodLabel } from '../lib/payment-method';

// The panel renders in a portal, yet React events still bubble to the row,
// whose click opens the order peek.
const stopRowActivation = (event: SyntheticEvent): void => {
  event.stopPropagation();
};

/** Label-over-value pairs with a hairline between them; missing values are skipped. */
function FactPairs({ pairs }: { pairs: { label: string; value: ReactNode }[] }): ReactElement {
  return (
    <dl className="orders-pop-facts">
      {pairs.map((pair) => (
        <div key={pair.label} className="orders-pop-facts__pair">
          <dt>{pair.label}</dt>
          <dd>{pair.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function OrderAmount({
  parsed,
}: {
  parsed: Pick<ParsedOrderSnapshot, 'totals' | 'paymentStatus' | 'paymentMethod' | 'placedAt' | 'codToCollect'>;
}): ReactElement {
  const orders = useMessages('orders');
  const copy = orders.listPage.amountPop;
  const format = useFormat();
  const { totals, paymentStatus: status } = parsed;
  if (!totals) return <EmptyValue />;

  const amount = format.money(totals.total, totals.currency);
  const title = status ? orders.orderDetailHeader.payment[status] : undefined;
  const method = paymentMethodLabel(parsed.paymentMethod);
  // The rows must add up to the total. A tax-exclusive order lists net products
  // and net shipping and adds the tax; otherwise products are gross, so shipping
  // is too. A channel discount comes off last, as in OrderTotalsPanel.
  const taxExclusive = totals.taxTreatment === 'exclusive';
  const shipping = taxExclusive ? totals.shipping : (totals.shippingGross ?? totals.shipping);
  const discount = totals.discountTotal ?? 0;
  const codAmount =
    parsed.codToCollect && Number.isFinite(Number(parsed.codToCollect.amount))
      ? format.money(Number(parsed.codToCollect.amount), parsed.codToCollect.currency)
      : amount;
  const pairs = [
    ...(method ? [{ label: copy.method, value: method }] : []),
    ...(status === 'awaiting' && parsed.placedAt
      ? [{ label: copy.waitingSince, value: <TimeDisplay iso={parsed.placedAt} format="relative" /> }]
      : []),
    { label: copy.products, value: format.money(totals.subtotal, totals.currency) },
    { label: copy.shipping, value: format.money(shipping, totals.currency) },
    ...(taxExclusive && totals.tax > 0
      ? [{ label: copy.tax, value: format.money(totals.tax, totals.currency) }]
      : []),
    ...(discount > 0
      ? [{ label: copy.discount, value: `−${format.money(discount, totals.currency)}` }]
      : []),
  ];
  const tone = status === 'awaiting' ? 'warning' : status === 'cod' ? 'review' : undefined;

  return (
    <PopoverOnHover
      title={title}
      ariaLabel={title}
      width={260}
      align="end"
      trigger={(props) => (
        <button
          type="button"
          className="orders-amount mono tabular"
          data-tone={tone}
          aria-label={title ? interpolate(copy.aria, { amount, status: title }) : undefined}
          {...props}
        >
          {amount}
        </button>
      )}
    >
      <div className="orders-pop" onClick={stopRowActivation}>
        <FactPairs pairs={pairs} />
        {status === 'awaiting' ? <p className="orders-pop__note">{copy.awaitingNote}</p> : null}
        {status === 'cod' ? (
          <p className="orders-pop__note">{interpolate(copy.codNote, { amount: codAmount })}</p>
        ) : null}
      </div>
    </PopoverOnHover>
  );
}

export function OrderPlacedTime({
  placedAt,
  createdAt,
}: {
  placedAt: string | undefined;
  createdAt: string | undefined;
}): ReactElement | null {
  const copy = useMessages('orders').listPage.placedPop;
  const format = useFormat();
  // No placed instant, no "placed" claim: the received date is not the same fact.
  if (!placedAt) return null;
  const pairs = [
    { label: copy.placedInChannel, value: <TimeDisplay iso={placedAt} format="datetime" /> },
    ...(createdAt
      ? [{ label: copy.receivedInOpenLinker, value: <TimeDisplay iso={createdAt} format="datetime" /> }]
      : []),
  ];
  return (
    <PopoverOnHover
      width={260}
      align="end"
      ariaLabel={copy.placedInChannel}
      trigger={(props) => (
        <button
          type="button"
          className="orders-when"
          aria-label={interpolate(copy.aria, { time: format.relativeTime(placedAt) })}
          {...props}
        >
          <TimeDisplay iso={placedAt} format="relative" />
        </button>
      )}
    >
      <div className="orders-pop" onClick={stopRowActivation}>
        <FactPairs pairs={pairs} />
      </div>
    </PopoverOnHover>
  );
}
