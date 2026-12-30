/**
 * Order Line Items Panel
 *
 * Renders an order's parsed line items as a DataTable (product thumbnail +
 * name/SKU, tax rate, qty, unit price, line total). The financial rollup lives
 * in a sibling `OrderTotalsPanel` (split in #382) so the summary stays visible
 * when items fail to parse.
 *
 * The tax-rate column (#2254) follows one rule: **an answer is text, only an
 * exception is a badge.** A known rate, a zero and an exemption are all
 * answers, so they read the way the money beside them reads - monospace,
 * tabular, quiet - with a provenance caption underneath. Only *no rate* and
 * *rate conflict* get colour. A green pill on every known rate would put three
 * badges on every line of every order and spend attention on the base case,
 * which is the opposite of what the badge is for.
 *
 * The column carries **no `hideBelow`**. This panel passes no `cardView`, so
 * there is no card to keep four facts in - the class would simply delete the
 * blocking state on a phone, on the one screen that diagnoses it.
 */
import { useMemo, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AbsentValue, Button, DataTable, EmptyState, Infotip, StatusBadge } from '@openlinker/ui';
import type { DataTableColumn } from '@openlinker/ui';
import { OrderLineItemIdentity } from './order-line-item-identity';
import { isUnmatchedProductId } from '../lib/unmatched-product-id';
import { formatTaxRate } from '../../../shared/format/format-tax-rate';
import {
  interpolate,
  useFormat,
  useMessages,
  usePlural,
  type Messages,
  type PluralFn,
  type ResolvedCopy,
} from '../../../shared/i18n';
import type { ParsedOrderItem, ParsedOrderTotals } from '../api/order-snapshot.schema';
import type {
  OrderBundleComponent,
  OrderBundleLine,
  OrderGiftSlotCost,
  OrderLineCost,
} from '../api/orders.types';
import { GiftLineTag } from '../../gifts';
import { useOrderLineCosts, type OrderLineCostsState } from '../hooks/use-order-line-costs';

type LineItemsCopy = ResolvedCopy<Messages['orders']>['orderLineItems'];

interface OrderLineItemsPanelProps {
  items: ParsedOrderItem[];
  /** Opens a product's peek from its line (#4286). */
  onOpenProduct?: (productId: string) => void;
  /** Extra content under a line's name, e.g. the unmatched-product badge (#4461). */
  lineExtra?: (item: ParsedOrderItem) => ReactNode;
  /**
   * Only used for per-line price formatting. Totals are rendered separately
   * by `OrderTotalsPanel`.
   */
  totals?: ParsedOrderTotals;
  /**
   * Enables the "Cost at order time" and "Margin" columns (#3588). Absent means
   * no cost read at all, so a caller without an order id renders as before.
   */
  internalOrderId?: string;
  /**
   * The channel's own quantity for each line an operator lowered (#3544), by
   * order line id. `items` is the order AS EDITED, so this is what lets the cell
   * show both figures: "2 was 3". Absent for an order nobody edited.
   */
  channelQuantities?: ReadonlyMap<string, number>;
  /**
   * The order's bundle lines with their frozen components (#3624). Each bundle
   * line is followed by its components, indented, with no price of their own:
   * the buyer paid for the bundle. Absent for an order with no bundle, which
   * renders exactly as before.
   */
  bundleLines?: readonly OrderBundleLine[];
  /** The connection issuing the order's sales document, once there is one (#3940): the gift tag names where a gift's form came from. */
  documentConnectionId?: string | null;
  /** The issued document's number, once there is one, for the "on the document" line. */
  documentNumber?: string | null;
}

type DisplayRow =
  | { kind: 'line'; item: ParsedOrderItem; bundle?: OrderBundleLine }
  | { kind: 'component'; parent: ParsedOrderItem; bundle: OrderBundleLine; component: OrderBundleComponent };

const displayRowKey = (row: DisplayRow): string =>
  row.kind === 'line' ? row.item.id : row.component.lineId;

export function OrderLineItemsPanel({
  items,
  totals,
  internalOrderId,
  channelQuantities,
  bundleLines,
  documentConnectionId = null,
  onOpenProduct,
  lineExtra,
  documentNumber = null,
}: OrderLineItemsPanelProps): ReactElement {
  const bundleCopy = useMessages('bundles');
  const currency = totals?.currency;
  const copy = useMessages('orders').orderLineItems;
  const format = useFormat();
  const costs = useOrderLineCosts(internalOrderId);
  // Borrowed from the bulk review step rather than invented: a 200-line order
  // gets an alert naming the offending lines and then leaves the operator to
  // find them. Same two controls, same behaviour.
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const flaggedCursor = useRef(0);
  const tableRef = useRef<HTMLDivElement>(null);

  const flagged = useMemo(() => items.filter(isFlaggedLine), [items]);
  const rows = onlyFlagged ? flagged : items;

  function jumpToNextFlagged(): void {
    if (flagged.length === 0) return;
    const next = flagged[flaggedCursor.current % flagged.length];
    flaggedCursor.current += 1;
    const target = tableRef.current?.querySelector<HTMLElement>(
      `[data-line-id="${CSS.escape(next.id)}"]`,
    );
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target?.focus?.();
  }

  const bundleByLine = new Map((bundleLines ?? []).map((bundle) => [bundle.lineId, bundle] as const));
  const displayRows: DisplayRow[] = rows.flatMap((item): DisplayRow[] => {
    const bundle = bundleByLine.get(item.id);
    return bundle === undefined
      ? [{ kind: 'line', item }]
      : [
          { kind: 'line', item, bundle },
          ...bundle.components.map(
            (component): DisplayRow => ({ kind: 'component', parent: item, bundle, component }),
          ),
        ];
  });

  const lineColumns: DataTableColumn<ParsedOrderItem>[] = [
    {
      id: 'product',
      header: copy.columns.product,
      cell: (item) => (
        <OrderLineItemIdentity
          name={item.name}
          code={
            item.sku
              ? // A bare channel offer number on a bundle line reads like a SKU or a tax id.
                bundleByLine.has(item.id) && /^\d+$/.test(item.sku)
                ? `${copy.offerPrefix} ${item.sku}`
                : item.sku
              : `${copy.idPrefix} ${item.productId ?? item.id}`
          }
          codeIsFallback={!item.sku}
          imageSrc={item.imageUrl}
          placeholderName={item.name ?? item.sku ?? item.productId ?? item.id}
          onOpen={
            item.productId && onOpenProduct && !isUnmatchedProductId(item.productId)
              ? () => {
                  onOpenProduct(item.productId as string);
                }
              : undefined
          }
          extra={
            <>
              {/* The order's own unmatched-line badge (#4461) replaces the plain
                  "not in catalogue" note, so a line never carries both. */}
              {lineExtra?.(item) ??
                (isUnmatchedProductId(item.productId) ? (
                  <span className="order-line-item__catalogue-note" title={copy.notInCatalogue.hint}>
                    <StatusBadge tone="neutral" compact>
                      {copy.notInCatalogue.label}
                    </StatusBadge>
                    {/* `title` is hover-only; keyboard and screen-reader users get the hint here. */}
                    <span className="sr-only">{copy.notInCatalogue.hint}</span>
                  </span>
                ) : null)}
              {bundleByLine.has(item.id) ? (
                <BundleLineNotes
                  bundle={bundleByLine.get(item.id) as OrderBundleLine}
                  name={item.name ?? item.sku ?? item.id}
                />
              ) : null}
              {item.gift ? (
                <GiftLineTag
                  lineKey={item.sku ?? item.id}
                  gift={item.gift}
                  currency={currency}
                  costState={
                    !costs.enabled
                      ? 'unavailable'
                      : costs.status === 'loaded'
                        ? 'ready'
                        : costs.status === 'error'
                          ? 'failed'
                          : 'loading'
                  }
                  costNet={
                    costs.enabled && costs.status === 'loaded'
                      ? (costForItem(items, costs, item)?.costOfGoods ?? null)
                      : undefined
                  }
                  documentConnectionId={documentConnectionId}
                />
              ) : null}
            </>
          }
        />
      ),
    },
    {
      id: 'taxRate',
      header: copy.columns.taxRate,
      cell: (item) => <TaxRateCell item={item} />,
    },
    {
      id: 'qty',
      header: copy.columns.qty,
      align: 'right',
      cell: (item) => {
        const channelQuantity = channelQuantities?.get(item.id);
        return (
          <span>
            {format.number(item.quantity)}
            {channelQuantity !== undefined && channelQuantity !== item.quantity ? (
              <span className="order-edit-was" data-testid="order-edit-line-was">
                {` ${interpolate(copy.qtyWas, { quantity: format.number(channelQuantity) })}`}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      id: 'unitPrice',
      header: copy.columns.unitPrice,
      align: 'right',
      cell: (item) => (
        <span className="mono-text">{format.money(item.price, currency)}</span>
      ),
    },
    {
      id: 'lineTotal',
      header: copy.columns.total,
      align: 'right',
      cell: (item) => (
        <span className="mono-text">{format.money(item.price * item.quantity, currency)}</span>
      ),
    },
    ...(costs.enabled ? buildCostColumns(items, costs, copy, new Set(bundleByLine.keys())) : []),
  ];

  // Components sit under their bundle line and carry only what is theirs: a
  // name, a quantity, and the fact that their price is inside the bundle's.
  // Every other column is empty for them, never a repeated or invented figure.
  const columns: DataTableColumn<DisplayRow>[] = lineColumns.map(({ accessor, ...column }) => ({
    ...column,
    ...(accessor === undefined
      ? {}
      : { accessor: (row: DisplayRow) => (row.kind === 'line' ? accessor(row.item) : null) }),
    cell: (row: DisplayRow): ReactNode => {
      if (row.kind === 'line') return column.cell(row.item);
      if (column.id === 'product') {
        return (
          <div className="order-line-item--child" style={{ paddingLeft: 'var(--space-5)', borderLeft: '2px solid var(--border-subtle)' }}>
            <OrderLineItemIdentity
              name={row.component.name}
              code={row.component.sku ?? row.component.variantId}
              codeIsFallback={!row.component.sku}
              placeholderName={row.component.name ?? row.component.sku ?? row.component.variantId}
            />
            <span className="cx-tag cx-tag--quiet" data-testid={`order-bundle-deducts-${row.component.sku ?? row.component.variantId}`}>
              {bundleCopy.order.deductsStock}
            </span>
            {row.component.giftSlot === true ? (
              <GiftSlotNote
                component={row.component}
                currency={currency}
                cost={
                  costs.enabled && costs.status === 'loaded'
                    ? (costs.giftSlots.find(
                        (gift) => gift.componentLineId === row.component.lineId,
                      ) ?? null)
                    : null
                }
              />
            ) : null}
          </div>
        );
      }
      if (column.id === 'qty') {
        return (
          <span>
            {row.component.quantity}
            {row.component.perUnit > 0 && row.component.perUnit !== row.component.quantity ? (
              <span className="text-muted" data-testid={`order-bundle-per-unit-${row.component.sku ?? row.component.variantId}`}>
                {` ${interpolate(bundleCopy.order.perBundleUnit, { n: row.component.perUnit })}`}
              </span>
            ) : null}
          </span>
        );
      }
      if (column.id === 'unitPrice') {
        // The gift slot is shown at what the buyer pays for it, not as part of the set price.
        return row.component.giftSlot === true ? (
          <span className="mono-text">{format.money(0, currency)}</span>
        ) : (
          <span className="text-muted">{bundleCopy.order.inBundlePrice}</span>
        );
      }
      return null;
    },
  }));

  if (items.length === 0) {
    return (
      <EmptyState
        liveRegion="off"
        title={copy.emptyTitle}
        message={copy.emptyMessage}
      />
    );
  }

  return (
    <div className="order-line-items" ref={tableRef}>
      {flagged.length > 0 ? (
        <div className="ds-row order-pricing__flagged" style={{ gap: 'var(--space-2)' }}>
          <Button
            tone="secondary"
            aria-pressed={onlyFlagged}
            onClick={() => { setOnlyFlagged((v) => !v); }}
          >
            {copy.onlyFlagged}
          </Button>
          <Button tone="ghost" onClick={jumpToNextFlagged}>
            {copy.jumpToNextFlagged}
          </Button>
        </div>
      ) : null}
      <div data-testid={costs.enabled ? 'order-items-cost-table' : undefined}>
        <DataTable
          caption={copy.caption}
          columns={columns}
          rows={displayRows}
          rowKey={displayRowKey}
          tableTestId={bundleByLine.size > 0 ? 'order-bundle-lines' : undefined}
          rowAttributes={(row): Record<string, string> => {
            if (row.kind === 'component') {
              return { 'data-testid': `order-bundle-line-${row.component.sku ?? row.component.variantId}` };
            }
            if (row.bundle !== undefined) {
              return { 'data-testid': `order-bundle-line-${row.item.sku ?? row.item.id}` };
            }
            if (row.item.gift) {
              return { 'data-testid': `order-gift-line-${row.item.sku ?? row.item.id}` };
            }
            return costs.enabled && costForItem(items, costs, row.item)?.gapReason === 'no-cost'
              ? { 'data-testid': 'order-line-no-cost' }
              : {};
          }}
        />
      </div>
      {bundleByLine.size > 0 ? (
        <BundleShipStrip items={items} bundleByLine={bundleByLine} documentNumber={documentNumber} />
      ) : null}
      {costs.enabled && costs.status === 'loaded' ? (
        <CostFootnote
          lines={costs.lines.filter((line) => !bundleLineNumbers(items, bundleByLine).has(line.lineNumber))}
        />
      ) : null}
    </div>
  );
}

/**
 * The gift slot of a set, shown once in its own line (#3934): marked as a gift,
 * what the customer pays for it, and, only where the session may read costs and
 * the cost is known, what it costs the seller. An unknown cost is left out
 * rather than shown as zero.
 */
function GiftSlotNote({
  component,
  currency,
  cost,
}: {
  component: OrderBundleComponent;
  currency: string | undefined;
  cost: OrderGiftSlotCost | null;
}): ReactElement {
  const copy = useMessages('bundles');
  const format = useFormat();
  const key = component.sku ?? component.variantId;
  return (
    <div className="text-muted">
      <span data-testid={`order-bundle-gift-mark-${key}`}>{copy.order.giftMark}</span>{' '}
      <span role="note" data-testid={`order-bundle-gift-cost-${key}`}>
        {interpolate(copy.order.giftPays, { price: format.money(0, currency) })}
        {cost !== null && cost.totalCostNet !== null
          ? ` · ${interpolate(copy.order.giftCosts, { cost: format.money(cost.totalCostNet, currency) })}`
          : ''}
      </span>
    </div>
  );
}

/**
 * What a bundle line says about itself: that it is a bundle and, when the
 * bundle has been changed since the order was frozen, one sentence saying the
 * order keeps the composition it was frozen with. No version numbers: the
 * operator decides nothing by them.
 */
function BundleLineNotes({ bundle, name }: { bundle: OrderBundleLine; name: string }): ReactElement {
  const copy = useMessages('bundles');
  const components = bundle.components
    .map((component) => `${component.name ?? component.sku ?? component.variantId} x${component.quantity}`)
    .join(' + ');
  return (
    <>
      <Link
        to={`/products/bundles/${encodeURIComponent(bundle.bundleVariantId)}`}
        className="ux-bundle-chip"
        title={`${copy.order.bundleTooltip}\n${components}`}
        aria-label={interpolate(copy.order.openBundle, { name })}
        data-testid="order-bundle-link"
      >
        <StatusBadge tone="info" compact>
          {copy.order.bundleMark}
        </StatusBadge>
      </Link>
      <span className="ux-bundle-note" data-testid="order-bundle-note">
        {copy.order.bundleNote}
      </span>
      {bundle.olderComposition ? (
        <span className="text-muted" data-testid="order-bundle-old-composition-note">
          {copy.order.oldComposition}
        </span>
      ) : null}
    </>
  );
}

/**
 * Reconciles pick list, parcel and document in two lines: what the packer puts
 * in the box (the physical components) and what the sales document carries
 * (the bundle as one line). Without it the operator has to infer both from the
 * indented rows above.
 */
function BundleShipStrip({
  items,
  bundleByLine,
  documentNumber,
}: {
  items: ParsedOrderItem[];
  bundleByLine: ReadonlyMap<string, OrderBundleLine>;
  documentNumber: string | null;
}): ReactElement {
  const copy = useMessages('bundles');
  const shipLine = [...bundleByLine.values()]
    .flatMap((bundle) => bundle.components)
    .map((component) => `${component.quantity} x ${component.name ?? component.sku ?? component.variantId}`)
    .join(', ');
  const documentLine = items
    .filter((item) => bundleByLine.has(item.id))
    .map((item) => `${item.quantity} x ${item.name ?? item.sku ?? item.id}`)
    .join(', ');
  return (
    <div className="ux-pack-strip" data-testid="order-bundle-ship-strip">
      <p className="ux-pack-strip__row">
        <span className="ux-pack-strip__label">{copy.order.shipLabel}</span>
        <strong>{shipLine}</strong>
      </p>
      {documentNumber !== null ? (
        <p className="ux-pack-strip__row" data-testid="order-bundle-document-line">
          <span className="ux-pack-strip__label">
            {interpolate(copy.order.documentLabel, { number: documentNumber })}
          </span>
          <strong>{documentLine}</strong>
        </p>
      ) : null}
      <p className="ux-pack-strip__hint">{copy.order.shipHint}</p>
    </div>
  );
}

/** A line an operator has to act on: no rate at all, or two systems disagreeing. */
function isFlaggedLine(item: ParsedOrderItem): boolean {
  return !item.taxRate || Boolean(item.taxRateChannel);
}

/**
 * One line's tax rate.
 *
 * Four renderings, and the split between them is the epic's central claim:
 * a rate, a zero and an exemption are ANSWERS and read as text; only an absence
 * and a disagreement are exceptions and get a badge.
 */
function TaxRateCell({ item }: { item: ParsedOrderItem }): ReactElement {
  const { columns, taxRate: copy } = useMessages('orders').orderLineItems;
  const plural = usePlural();
  // Phone only: the column header is not on screen there (#4286).
  const phoneLabel = <span className="order-line-item__phone-label">{columns.taxRateShort}</span>;
  if (!item.taxRate) {
    return (
      <span className="order-line-item__product-info" data-line-id={item.id} tabIndex={-1}>
        {phoneLabel}
        <StatusBadge tone="error" withDot compact>
          {copy.missing}
        </StatusBadge>
        <span className="order-line-item__sku text-muted">{copy.missingHint}</span>
      </span>
    );
  }

  if (item.taxRateChannel) {
    return (
      <span className="order-line-item__product-info" data-line-id={item.id} tabIndex={-1}>
        {phoneLabel}
        <span className="mono-text">{formatTaxRate(item.taxRate)}</span>
        <StatusBadge tone="conflict" withDot compact>
          {copy.conflict}
        </StatusBadge>
        <span className="order-line-item__sku text-muted">
          {interpolate(copy.conflictDetail, {
            shopRate: formatTaxRate(item.taxRate),
            channelRate: formatTaxRate(item.taxRateChannel),
          })}
        </span>
      </span>
    );
  }

  return (
    <span className="order-line-item__product-info">
      {phoneLabel}
      <span className="mono-text">{formatTaxRate(item.taxRate)}</span>
      <span className="order-line-item__sku text-muted">{provenanceCaption(item, copy, plural)}</span>
    </span>
  );
}

/**
 * Where the rate came from and when it was read. Shown rather than enforced:
 * there is no freshness rule, because rate changes are announced ahead and do
 * not apply retroactively.
 */
function provenanceCaption(
  item: ParsedOrderItem,
  copy: LineItemsCopy['taxRate'],
  plural: PluralFn,
): ReactElement | string {
  const from =
    item.taxSource === 'shop'
      ? copy.fromShop
      : item.taxSource === 'channel'
        ? copy.fromChannel
        : item.taxSource === 'backfill'
          ? copy.fromBackfill
          : item.taxSource === 'operator'
            ? copy.fromOperator
            : null;
  if (!from) return <AbsentValue label={copy.sourceNotRecorded} />;
  if (!item.taxRateReadAt) return from;
  const readAt = new Date(item.taxRateReadAt);
  if (!Number.isFinite(readAt.getTime())) return from;
  const days = Math.floor((Date.now() - readAt.getTime()) / 86_400_000);
  const read = days >= 1 ? plural(days, copy.readDaysAgo) : copy.readToday;
  return `${from}, ${read}`;
}

/**
 * The cost row of an item. Lines are written in `items[]` order, so the item's
 * position is its `lineNumber`; a product id that disagrees means the two lists
 * drifted (e.g. a dropped malformed item) and the line is treated as unknown
 * rather than showing another line's cost.
 */
function costForItem(
  items: ParsedOrderItem[],
  costs: OrderLineCostsState,
  item: ParsedOrderItem,
): OrderLineCost | null {
  if (costs.status !== 'loaded') return null;
  const index = items.indexOf(item);
  const line = costs.lines.find((candidate) => candidate.lineNumber === index);
  if (!line) return null;
  if (item.productId && line.productId !== item.productId) return null;
  return line;
}

/**
 * Cost and margin in one column (#4526): the margin is the answer, the cost it
 * came from sits under it, and why the cost never moves is one click away in
 * the header instead of a sentence under every table.
 */
function buildCostColumns(
  items: ParsedOrderItem[],
  costs: OrderLineCostsState,
  copy: LineItemsCopy,
  bundleLineIds: ReadonlySet<string>,
): DataTableColumn<ParsedOrderItem>[] {
  return [
    {
      id: 'costAndMargin',
      header: (
        <span className="order-pricing__th">
          {copy.columns.costAndMargin}
          <Infotip
            align="end"
            ariaLabel={copy.cost.infoLabel}
            definitions={[
              {
                term: copy.columns.costAtOrderTime,
                text: `${copy.cost.footnoteFrozen} ${copy.cost.footnoteNextOrder}`,
              },
            ]}
          />
        </span>
      ),
      align: 'right',
      cell: (item) => {
        const line = costForItem(items, costs, item);
        const fromComponents = bundleLineIds.has(item.id);
        return (
          <span className="order-line-money">
            {/* Phone only: the column header is not on screen there (#4286). */}
            <span className="order-line-money__label">{copy.columns.costAndMargin}</span>
            <MarginCell line={line} currency={costs.currency} fromComponents={fromComponents} />
            <span className="order-line-money__sub">
              <CostCell line={line} fromComponents={fromComponents} prefix={copy.cost.costPrefix} />
            </span>
          </span>
        );
      },
    },
  ];
}

function CostCell({
  line,
  fromComponents = false,
  prefix,
}: {
  line: OrderLineCost | null;
  fromComponents?: boolean;
  /** Names the figure when it sits under the margin ("cost PLN 605.00"). */
  prefix?: string;
}): ReactElement {
  const copy = useMessages('orders').orderLineItems.cost;
  const format = useFormat();
  // A bundle has no cost of its own: it is the sum of its components, so "not
  // recorded" on the bundle line would send the operator to a product that
  // cannot carry one.
  if (fromComponents && (!line || line.costOfGoods === null)) {
    return <span className="text-muted" data-testid="order-bundle-cost-from-components">{copy.fromComponents}</span>;
  }
  if (!line) return <AbsentValue label={copy.notAvailable} />;
  if (line.costOfGoods !== null) {
    return (
      <span>
        {prefix ? `${prefix} ` : null}
        <span className="mono-text">{format.money(line.costOfGoods, line.unitCostCurrency ?? undefined)}</span>
      </span>
    );
  }
  if (line.gapReason === 'currency-mismatch' && line.unitCostNet !== null) {
    return (
      <span
        className="mono-text"
        title={copy.currencyMismatchTitle}
      >
        {format.money(Number(line.unitCostNet) * line.quantity, line.unitCostCurrency ?? undefined)}
      </span>
    );
  }
  if (line.gapReason === 'no-variant') {
    return <AbsentValue label={copy.noVariant} />;
  }
  if (line.gapReason === 'cost-entered-after-sale') {
    return (
      <span title={copy.enteredAfterSaleTitle}>
        <StatusBadge tone="neutral" compact>
          {copy.notRecorded}
        </StatusBadge>
      </span>
    );
  }
  return (
    <StatusBadge tone="warning" withDot compact>
      {copy.notRecorded}
    </StatusBadge>
  );
}

function MarginCell({
  line,
  currency,
  fromComponents = false,
}: {
  line: OrderLineCost | null;
  currency: string | null;
  fromComponents?: boolean;
}): ReactElement {
  const copy = useMessages('orders').orderLineItems.cost;
  const format = useFormat();
  // Same reasoning as the cost cell: the bundle's cost comes from its
  // components, so "out of margin" would contradict it on the same row.
  if (fromComponents && (!line || line.margin === null)) {
    return <span className="text-muted">{copy.marginFromComponents}</span>;
  }
  if (!line) return <AbsentValue label={copy.marginNotAvailable} />;
  if (line.margin !== null) {
    return <span className="mono-text">{format.money(line.margin, currency ?? undefined)}</span>;
  }
  return <span className="text-muted">{copy.notInMargin}</span>;
}

/**
 * The one thing to do about cost, when there is one: a link to add the missing
 * cost. Why a cost never changes lives in the column header's infotip (#4526).
 */
function CostFootnote({ lines }: { lines: OrderLineCost[] }): ReactElement | null {
  const copy = useMessages('orders').orderLineItems.cost;
  const plural = usePlural();
  const missingLines = lines.filter((line) => line.gapReason === 'no-cost' && line.variantId !== null);
  const missing = new Set(missingLines.map((line) => line.variantId)).size;
  if (missing === 0) return null;
  // Naming the product is what makes the link actionable: "for 1 variant" does
  // not say which of the order's lines (or bundle components) lacks a cost.
  const missingSkus = [...new Set(missingLines.map((line) => line.sku).filter((sku): sku is string => !!sku))];
  const addCostLabel =
    missingSkus.length > 0 && missingSkus.length === missing
      ? interpolate(copy.addCostFor, { names: missingSkus.slice(0, 3).join(', ') + (missingSkus.length > 3 ? '...' : '') })
      : plural(missing, copy.addCost);
  return (
    <p className="order-pricing__action" data-testid="order-line-cost-note">
      <Link to="/products/cost-prices" data-testid="order-line-add-cost">
        {addCostLabel}
      </Link>
    </p>
  );
}

/** Cost-line numbers (the line's position in the order) that belong to a bundle line. */
function bundleLineNumbers(
  items: readonly ParsedOrderItem[],
  bundleByLine: ReadonlyMap<string, OrderBundleLine>,
): Set<number> {
  const numbers = new Set<number>();
  items.forEach((item, index) => {
    if (bundleByLine.has(item.id)) numbers.add(index);
  });
  return numbers;
}
