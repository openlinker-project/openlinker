/**
 * OrderPeekDetail (#4026)
 *
 * The lower half of the order peek: the buyer note and the items (a mapped
 * line opens its product's peek). Addresses, dates and references are the
 * order page's - the peek links there instead of repeating them (#4526).
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement, ReactNode } from 'react';
import { DataTable, ProductThumbnail, StatusBadge } from '@openlinker/ui';
import type { DataTableColumn } from '@openlinker/ui';
import { productImageProxyPath, VariantThumbnail } from '../../products';
import { parseOrderSnapshot } from '../api/order-snapshot.schema';
import type { OrderBundleComponent } from '../api/orders.types';
import { GiftLineTag, OrderGiftAttention } from '../../gifts';
import { useOrderQuery } from '../hooks/use-order-query';
import { isUnmatchedProductId } from '../lib/unmatched-product-id';
import { useMessages as useBundleMessages } from '../../../shared/i18n';

type ParsedItem = ReturnType<typeof parseOrderSnapshot>['items'][number];

/** A peek row: an order line, or a component of a bundle line shown under it (#3935). */
type PeekRow =
  | { kind: 'item'; id: string; item: ParsedItem }
  | { kind: 'component'; id: string; component: OrderBundleComponent };
import type { OrderRecord } from '../api/orders.types';
import { getBcp47Locale, interpolate, useLocale, useMessages } from '../../../shared/i18n';
import { OrderRowBuyerNote } from './order-row-buyer-note';
import { PeekGlyph } from '../../../shared/ui/capped-badges';

const EMPTY = '-';

export interface OrderPeekDetailProps {
  order: OrderRecord;
  /** One or two letters standing in for the item thumbnail (the source's short label). */
  thumbLabel: string;
  /**
   * Opens a mapped line's product. The page owns it: the product peek opens on
   * top of the order peek, and a feature may not import a page.
   */
  onOpenProduct?: (productId: string) => void;
}

export function OrderPeekDetail({ order, thumbLabel, onOpenProduct }: OrderPeekDetailProps): ReactElement {
  const ordersCopy = useMessages('orders');
  const COPY = ordersCopy.peek;
  const notInCatalogue = ordersCopy.orderLineItems.notInCatalogue;
  const parsed = parseOrderSnapshot(order.orderSnapshot);
  const { locale } = useLocale();
  const currency = parsed.totals?.currency;
  const money = (amount: number): string =>
    currency
      ? new Intl.NumberFormat(getBcp47Locale(locale), { style: 'currency', currency }).format(amount)
      : amount.toFixed(2);

  const bundleCopy = useBundleMessages('bundles');
  // The bundle components are frozen on the order and arrive with the detail read
  // only; the list row says whether there is anything to fetch (#3935).
  const detail = useOrderQuery(order.hasBundle === true ? order.internalOrderId : '');
  const bundleLines = detail.data?.bundleLines ?? [];
  const bundleLineIds = new Set(bundleLines.map((bundle) => bundle.lineId));
  const peekRows: PeekRow[] = parsed.items.flatMap((item): PeekRow[] => [
    { kind: 'item', id: item.id, item },
    ...(bundleLines.find((bundle) => bundle.lineId === item.id)?.components ?? []).map(
      (component): PeekRow => ({ kind: 'component', id: `${item.id}:${component.lineId}`, component }),
    ),
  ]);

  // A line from a connection with no catalogue (#4280) carries a synthetic
  // `unmatched:` id that names no product, so it is never opened or proxied.
  const openableProductId = (item: ParsedItem): string | null =>
    item.productId && !isUnmatchedProductId(item.productId) ? item.productId : null;

  const itemColumns: DataTableColumn<PeekRow>[] = [
    {
      id: 'product',
      header: COPY.columns.product,
      lines: 2,
      cell: (row): ReactNode => {
        if (row.kind === 'component') {
          return (
            <span className="order-peek-items__name order-peek-items__component">
              <span className="order-peek-items__title">{row.component.name ?? row.component.sku ?? row.component.lineId}</span>
              {row.component.sku ? <span className="mono-text text-muted">{row.component.sku}</span> : null}
              {row.component.giftSlot === true ? <span className="gift-chip">{bundleCopy.order.giftMark}</span> : null}
            </span>
          );
        }
        const item = row.item;
        const name = item.name ?? item.sku ?? item.id;
        const unmatched = isUnmatchedProductId(item.productId);
        const productId = openableProductId(item);
        return (
          <span className="order-peek-items__product">
            {productId ? (
              // Through the API's image proxy: the order's own image url is
              // the channel's, and a catalogue url can be an internal host.
              <VariantThumbnail
                src={productImageProxyPath(productId)}
                name={name}
                size="sm"
              />
            ) : item.imageUrl ? (
              <ProductThumbnail name={name} src={item.imageUrl} size="sm" />
            ) : (
              <span className="peek-panel__thumb" aria-hidden="true">
                {thumbLabel}
              </span>
            )}
            <span className="order-peek-items__name">
              <span className="order-peek-items__title">
                {name}
              </span>
              {item.sku ? <span className="mono-text text-muted">{item.sku}</span> : null}
              {unmatched ? (
                <span className="order-line-item__catalogue-note" title={notInCatalogue.hint}>
                  <StatusBadge tone="neutral" compact>
                    {notInCatalogue.label}
                  </StatusBadge>
                  {/* `title` is hover-only; keyboard and screen-reader users get the hint here. */}
                  <span className="sr-only">{notInCatalogue.hint}</span>
                </span>
              ) : item.productId ? null : (
                <span className="peek-panel__item-unmapped">{COPY.itemUnmapped}</span>
              )}
              {bundleLineIds.has(item.id) ? <span className="bundle-chip">{bundleCopy.order.bundleMark}</span> : null}
              {item.gift ? (
                <GiftLineTag lineKey={item.sku ?? item.id} gift={item.gift} currency={parsed.totals?.currency} />
              ) : null}
            </span>
          </span>
        );
      },
    },
    {
      id: 'quantity',
      header: COPY.columns.quantity,
      align: 'right',
      cell: (row) => <span className="tabular">{row.kind === 'component' ? row.component.quantity : row.item.quantity}</span>,
    },
    {
      id: 'total',
      header: COPY.columns.total,
      align: 'right',
      // A bundle component has no price of its own; it says where its money is.
      cell: (row) =>
        row.kind === 'component' ? (
          <span className="text-muted">{bundleCopy.order.inBundlePrice}</span>
        ) : (
          <span className="tabular order-peek-items__total">{money(row.item.price * row.item.quantity)}</span>
        ),
    },
    {
      id: 'go',
      header: <span className="sr-only">{COPY.columns.open}</span>,
      align: 'right',
      // The keyboard way in: the row click is mouse-only, this is a real button.
      cell: (row) => {
        if (row.kind === 'component') return null;
        const productId = openableProductId(row.item);
        if (!productId || !onOpenProduct) return null;
        return (
          <button
            type="button"
            className="peek-arrow order-peek-items__go"
            aria-label={interpolate(COPY.openProduct, { name: row.item.name ?? row.item.sku ?? row.item.id })}
            onClick={() => {
              onOpenProduct(productId);
            }}
          >
            <PeekGlyph />
          </button>
        );
      },
    },
  ];

  return (
    <>
      <OrderGiftAttention
        internalOrderId={order.internalOrderId}
        shopRejected={
          parsed.items.some((item) => item.gift != null) &&
          (order.syncStatus ?? []).some((entry) => entry.status === 'failed')
        }
      />
      {/* Only a note the buyer left; "the channel did not say" is the order page's to explain (#4526). */}
      {order.hasBuyerNote === true ? (
        <dl className="peek-panel__note">
          <OrderRowBuyerNote internalOrderId={order.internalOrderId} />
        </dl>
      ) : null}

      <section className="peek-section" aria-labelledby={`${order.internalOrderId}-items`}>
        <h3 className="peek-section__title" id={`${order.internalOrderId}-items`}>
          {COPY.items}
          <span className="peek-section__count tabular">{parsed.items.length}</span>
        </h3>
        {parsed.items.length === 0 ? (
          <p className="peek-section__empty">{EMPTY}</p>
        ) : (
          <DataTable
            className="peek-table order-peek-items"
            caption={COPY.items}
            columns={itemColumns}
            rows={peekRows}
            rowKey={(row) => row.id}
            // A mapped line opens its product's peek on top of this one; an
            // unmapped one has no product to open, so it does nothing and says so.
            onRowClick={(row) => {
              if (row.kind !== 'item' || !onOpenProduct) return;
              const productId = openableProductId(row.item);
              if (productId) onOpenProduct(productId);
            }}
            rowClassName={(row) =>
              row.kind === 'component'
                ? 'order-peek-items__row--component'
                : openableProductId(row.item) && onOpenProduct
                  ? 'order-peek-items__row--open'
                  : 'order-peek-items__row--static'
            }
          />
        )}
        {/* #4526 - the money sits with what it paid for: shipping, then the total. */}
        {parsed.totals ? (
          <dl className="order-peek-sum">
            <div>
              <dt>{COPY.itemsShipping}</dt>
              <dd className="tabular">{money(parsed.totals.shippingGross ?? parsed.totals.shipping)}</dd>
            </div>
            <div className="order-peek-sum__total">
              <dt>{COPY.itemsTotal}</dt>
              <dd className="tabular">{money(parsed.totals.total)}</dd>
            </div>
          </dl>
        ) : null}
      </section>

    </>
  );
}
