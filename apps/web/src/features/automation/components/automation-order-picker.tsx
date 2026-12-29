/**
 * Automation Order Picker (#4472)
 *
 * Which real order the rule's test runs against, shown the way the pack bench
 * queue shows a parcel: what is in it, who bought it, how it ships, from which
 * channel, for how much and when - never a bare id. Search narrows the list by
 * order number, buyer or product.
 *
 * Reads the order snapshot through `parseOrderSnapshot`, the same tolerant
 * reader the order pages use, so a malformed field leaves a gap rather than an
 * error.
 *
 * @module apps/web/src/features/automation/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { shortenId } from '@openlinker/ui';
import { getBcp47Locale, interpolate, useActiveLocale, useFormat, useMessages } from '../../../shared/i18n';
import { parseOrderSnapshot, type OrderRecord } from '../../orders';
import { AutoIcon } from './automation-icons';

interface PickerRow {
  id: string;
  number: string;
  title: string;
  more: number;
  buyer: string | null;
  delivery: string | null;
  source: string | null;
  total: string | null;
  when: string;
  haystack: string;
}

export interface AutomationOrderPickerProps {
  orders: readonly OrderRecord[];
  selected: string;
  onSelect: (orderId: string) => void;
  sourceName: (connectionId: string | null) => string | null;
}

export function AutomationOrderPicker({ orders, selected, onSelect, sourceName }: AutomationOrderPickerProps): ReactElement {
  const copy = useMessages('automation').dryRun.picker;
  const fmt = useFormat();
  const locale = useActiveLocale();
  const [query, setQuery] = useState('');

  const rows = useMemo<PickerRow[]>(() => {
    const when = new Intl.DateTimeFormat(getBcp47Locale(locale), {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    return orders.map((order) => {
      const snapshot = parseOrderSnapshot(order.orderSnapshot);
      const items = snapshot.items;
      const first = items[0];
      const address = snapshot.shippingAddress ?? snapshot.billingAddress;
      const buyer =
        [address?.firstName, address?.lastName].filter(Boolean).join(' ') || address?.company || null;
      // A marketplace number can be a uuid; the bench shows it shortened the same way.
      const raw = snapshot.orderNumber ?? order.internalOrderId;
      const number = raw.length > 16 ? shortenId(raw) : raw;
      const title = first ? `${first.quantity > 1 ? `${first.quantity}× ` : ''}${first.name ?? first.sku ?? copy.unnamedItem}` : copy.noItems;
      const totals = snapshot.totals;
      return {
        id: order.internalOrderId,
        number,
        title,
        more: Math.max(0, items.length - 1),
        buyer,
        delivery: order.sourceDeliveryMethodName ?? snapshot.shipping?.methodName ?? snapshot.pickupPoint?.name ?? null,
        source: sourceName(order.sourceConnectionId),
        total: totals ? fmt.money(totals.total, totals.currency) : null,
        when: when.format(new Date(snapshot.placedAt ?? order.createdAt)),
        haystack: [raw, buyer, ...items.map((i) => i.name ?? i.sku ?? '')].join(' ').toLowerCase(),
      };
    });
  }, [orders, locale, fmt, sourceName, copy]);

  const needle = query.trim().toLowerCase();
  const shown = needle === '' ? rows : rows.filter((row) => row.haystack.includes(needle));

  return (
    <div className="auto-pick" data-testid="automation-order-picker">
      <label className="auto-pick__search">
        <AutoIcon.Search size={15} />
        <input
          type="search"
          placeholder={copy.search}
          aria-label={copy.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <ul className="auto-pick__list" role="listbox" aria-label={copy.label}>
        {shown.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              role="option"
              aria-selected={row.id === selected}
              className={row.id === selected ? 'auto-pick__row is-on' : 'auto-pick__row'}
              onClick={() => onSelect(row.id)}
              data-testid={`automation-order-${row.id}`}
            >
              <span className="auto-pick__tile" aria-hidden="true">
                <AutoIcon.Box size={18} />
              </span>
              <span className="auto-pick__main">
                <span className="auto-pick__title">
                  <strong>{row.title}</strong>
                  {row.more > 0 ? <span className="auto-pick__more">{interpolate(copy.more, { n: row.more })}</span> : null}
                </span>
                <span className="auto-pick__line">
                  <code>{row.number}</code>
                  {row.buyer ? <span>{row.buyer}</span> : null}
                </span>
                <span className="auto-pick__line auto-pick__line--muted">
                  {row.delivery ? <span>{row.delivery}</span> : null}
                  {row.source ? <span className="auto-pick__source">{row.source}</span> : null}
                </span>
              </span>
              <span className="auto-pick__side">
                <strong>{row.when}</strong>
                {row.total ? <span>{row.total}</span> : null}
              </span>
            </button>
          </li>
        ))}
        {shown.length === 0 ? <li className="auto-pick__empty">{copy.noMatch}</li> : null}
      </ul>
    </div>
  );
}
