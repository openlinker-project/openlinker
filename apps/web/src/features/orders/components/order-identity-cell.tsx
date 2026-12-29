/**
 * OrderIdentityCell — shared two-line order identity cell (#1996, #2087).
 *
 * One renderer for the question three lists answer three different ways today:
 * *which order is this row?* A thumbnail beside the same two-level stack the app
 * already ships three times over (`.orders-cell-stack`, `.products-cell-stack`,
 * `.connection-cell__body`) — what a person reads on top, the rest beneath.
 *
 * Line 1 leads with the marketplace-facing order number, because that is the
 * string a buyer quotes and a seller searches for — shortened to a `head…tail`
 * form past 18 characters (see `formatOrderRef`) — and falls back to a shortened
 * internal id only when the number is absent — which, of the four order sources,
 * is only Erli (its mapper sets no `orderNumber`). Copy always writes the
 * **full** internal id, and says so; the shortened string on line 1 exists to be
 * read, not to be pasted into a support ticket.
 *
 * Props are flat and source-agnostic rather than an `OrderSummary` object:
 * Orders feeds them from `parseOrderSnapshot()` while Shipments and Invoices
 * feed them from the *nullable* `orderSummary` projection (#1995), so a caller
 * holding `orderSummary === null` still renders the id-only branch without
 * synthesising an object of nulls.
 *
 * Four recorded deviations from the mockup's frame 02, so no later reviewer
 * "fixes" them back:
 *
 * 1. **Frame 02's sixth state (`–`) is unreachable from production.** The mockup
 *    keys it on `orderSummary === null`, but `buildOrderSummary` returns null
 *    both for "no order record" AND for "the snapshot carries no parseable
 *    items", so a dash there would hide a live order. This cell keys the dash on
 *    a missing `orderId` instead and renders the id-only link for a null
 *    summary. A genuinely unresolvable order (an invoice pointing at an order OL
 *    can no longer resolve) has no signal yet — `EntityLabel`'s `name={null}`
 *    "Unknown" branch is where it belongs, and #2090 owns that decision.
 * 2. **An unnamed multi-item order states its count as a sentence**, not as a
 *    bare `+N`. The mockup gates all of line 2 on the item name, which silently
 *    drops a known item count on exactly the rows an operator triages
 *    (`awaiting_mapping` / `source_deleted` snapshots carry lines with no name).
 * 3. **The copy button is not hover-gated**, unlike `.copyable-id__copy`. That
 *    is `EntityLabel`'s app-wide behaviour at every existing call site, not
 *    something this cell chooses; changing it is a shared-primitive decision.
 * 4. **The cell owns order-reference shortening** (`formatOrderRef` below),
 *    absorbed from the Orders page rather than left to each caller. The mockup
 *    shows short shop numbers only, so it never faced Allegro's 36-character
 *    `checkoutFormId` — which IS Allegro's `orderNumber`, so the shortening is
 *    load-bearing rather than cosmetic. The full number stays reachable: it is
 *    the `nameTitle` on line 1 (hover) and names the copy button (screen
 *    reader). Copy itself writes the internal id, per this issue's AC.
 *
 * No page consumes it yet — #2089 (Shipments), #2090 (Invoices) and #2091
 * (Orders) wire it in, mirroring how #2027 delivered `ConnectionCell`.
 *
 * @module features/orders/components
 */
import type { ReactElement, ReactNode } from 'react';
import { EmptyValue, EntityLabel, ProductThumbnail, shortenId } from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { OrderTagChip } from './order-tag-chip';
import type { OrderTag } from '../api/orders.types';

/** How many tags a list row renders before folding the rest into "+N" (#3533). */
const TAGS_LINE_MAX_VISIBLE = 2;

export interface OrderIdentityCellProps {
  /**
   * Internal OL order id. Drives the link target and is what Copy writes —
   * never the shortened display form.
   */
  orderId: string;
  /** Source-native order number; the string a buyer quotes. */
  orderNumber?: string | null;
  /** The order's first line item's display name. */
  firstItemName?: string | null;
  /** The order's first line item's image URL, frozen at order-snapshot time. */
  firstItemImageUrl?: string | null;
  /**
   * The order's FULL line-item count (`items.length`), not the number of items
   * projected here and not a unit total — `2` renders `+1`.
   *
   * **Migration note for #2091:** the Orders page derives its `+N` today from
   * `itemsSummary()`, which filters to items that *have a name* before counting
   * the rest. Feed `parsed.items.length` instead, matching what
   * `buildOrderSummary` sends to Shipments and Invoices (#1995) — otherwise the
   * same chip means two different things on the same page, which is exactly the
   * divergence #1996 exists to end.
   */
  itemCount?: number | null;
  /**
   * Fired on name-link navigation only, never on Copy. Exists because the
   * Orders list captures a demo-analytics event when a row is opened (#1788),
   * and that call site must survive the migration to this cell.
   */
  onNavigate?: () => void;
  className?: string;
  /**
   * This row's assigned tags, resolved against the workspace vocabulary
   * (#3532/#3533) — the third line of the Order cell, max 2 + "+N". Absent
   * or empty renders no third line at all; tags are NOT a status and never
   * belong in the Status group.
   */
  tags?: readonly Pick<OrderTag, 'id' | 'name' | 'color'>[];
  /**
   * The order carries a gift line (#3940): a small gift mark beside the product
   * name, so the filter's result is recognisable without opening the order.
   */
  hasGift?: boolean;
  /** The order carries a bundle (#3935): a box mark beside the gift mark. */
  hasBundle?: boolean;
  /** Thumbnail size; the orders list uses a slightly larger one. */
  thumbnailSize?: 'sm' | 'md';
  /**
   * A warning mark pinned to the thumbnail's bottom-right corner (#4531), so a
   * row that needs a look stands out without another label or column.
   */
  thumbnailBadge?: ReactNode;
}

function MarkChip({
  kind,
  text,
  label,
  testId,
  hint,
}: {
  kind: 'gift' | 'bundle';
  text: string;
  label: string;
  testId: string;
  /** Longer explanation for the tooltip; the accessible name stays `label`. */
  hint?: string;
}): ReactElement {
  return (
    <span
      className={`orders-mark orders-mark--${kind}`}
      role="img"
      aria-label={label}
      title={hint ?? label}
      data-testid={testId}
    >
      {text}
    </span>
  );
}

export function OrderIdentityCell({
  orderId,
  orderNumber,
  firstItemName,
  firstItemImageUrl,
  itemCount,
  onNavigate,
  className = '',
  tags,
  hasGift = false,
  hasBundle = false,
  thumbnailSize = 'sm',
  thumbnailBadge,
}: OrderIdentityCellProps): ReactElement {
  const copy = useMessages('orders').identityCell;
  const plural = usePlural();
  if (!orderId) return <EmptyValue />;

  const { trimmedNumber, displayName, copyLabel, copiedLabel } = orderRefLabels(orderId, orderNumber, copy);
  const itemName = firstItemName?.trim() || null;
  const totalItems = typeof itemCount === 'number' && itemCount > 0 ? itemCount : 0;
  // `+N` counts what is NOT shown, so a single-item order renders no chip at
  // all — it must never read as though something is hidden.
  const moreCount = totalItems > 1 ? totalItems - 1 : 0;
  // `+4` alone leaves an operator (and a screen reader) to guess what is being
  // counted — lines, not units — so the chip states both facts on hover.
  const moreCountTitle = plural(moreCount, copy.moreLineItems, { total: totalItems });
  const classes = ['order-cell', className].filter(Boolean).join(' ');

  return (
    <span className={classes}>
      {/* Decorative by default (`alt=''` ⇒ aria-hidden): the item name is
          already text on line 2, and the order number is the row's label. The
          initial-glyph fallback covers the image-less case, which is most rows:
          only the WooCommerce order source populates `OrderItem.imageUrl` on
          ingestion (`woocommerce-order-source.adapter.ts`) — Allegro omits it
          deliberately, PrestaShop and Erli never set it. */}
      <span className="order-cell__thumb">
        <ProductThumbnail name={itemName ?? displayName} src={firstItemImageUrl} size={thumbnailSize} />
        {thumbnailBadge ? <span className="order-cell__thumb-badge">{thumbnailBadge}</span> : null}
      </span>
      <span className="order-cell__body">
        <span className="order-cell__headline">
          <EntityLabel
            id={orderId}
            name={displayName}
            showId={false}
            copyLabel={copyLabel}
            copiedLabel={copiedLabel}
            // `formatOrderRef` may have shortened line 1; without this the tooltip
            // would show the shortened form and the full number would be
            // unreachable to a sighted user (#2089). On the id-fallback branch
            // (every Erli-sourced order) the same argument applies to the id:
            // `shortenId` elides its middle, so `?? orderId` keeps the full value
            // hoverable instead of clipboard-only (#2091).
            nameTitle={trimmedNumber ?? orderId}
            to={`/orders/${orderId}`}
            onNavigate={onNavigate}
          />
        </span>
        <OrderCellMarks orderId={orderId} hasGift={hasGift} hasBundle={hasBundle} />
        {itemName ? (
          <span className="orders-items-line">
            <span className="text-muted orders-cell-sub orders-items-preview" title={itemName}>
              {itemName}
            </span>
            {moreCount > 0 ? (
              <span className="orders-more-count" title={moreCountTitle}>
                +{moreCount}
              </span>
            ) : null}
          </span>
        ) : totalItems > 1 ? (
          /* Deviation 2 (see the file header): a known count with no name to
             attach it to reads as a sentence, never as a dangling `+N`. Keeps
             the row height equal across the multi-item named and unnamed cases
             — a SINGLE unnamed item still renders no second line, deliberately,
             since there is no count worth stating. */
          <span className="text-muted orders-cell-sub">{plural(totalItems, copy.lineItems)}</span>
        ) : null}
        <OrderCellTags tags={tags} />
      </span>
    </span>
  );
}

/** The gift and bundle marks line (#3940/#3935), shared with the orders list's products cell. */
export function OrderCellMarks({
  orderId,
  hasGift,
  hasBundle,
}: {
  orderId: string;
  hasGift: boolean;
  hasBundle: boolean;
}): ReactElement | null {
  const giftCopy = useMessages('gifts');
  const bundleCopy = useMessages('bundles');
  if (!hasBundle && !hasGift) return null;
  return (
    <span className="orders-marks-line">
      {hasBundle ? <MarkChip kind="bundle" text={bundleCopy.order.bundleMark} label={giftCopy.filter.bundleRowIcon} hint={bundleCopy.order.bundleTooltip} testId={`orders-bundle-row-icon-${orderId}`} /> : null}
      {hasGift ? <MarkChip kind="gift" text={bundleCopy.order.giftMark} label={giftCopy.filter.rowIcon} testId={`orders-gift-row-icon-${orderId}`} /> : null}
    </span>
  );
}

/** The tags line (#3532/#3533): max two chips plus "+N", shared with the products cell. */
export function OrderCellTags({
  tags,
}: {
  tags: readonly Pick<OrderTag, 'id' | 'name' | 'color'>[] | undefined;
}): ReactElement | null {
  const plural = usePlural();
  const tagsCopy = useMessages('orders').orderTags;
  const hiddenTagNames = (tags ?? []).slice(TAGS_LINE_MAX_VISIBLE).map((tag) => tag.name);
  const moreTagsText = plural(hiddenTagNames.length, tagsCopy.moreTags, {
    names: hiddenTagNames.join(', '),
  });
  if (!tags || tags.length === 0) return null;
  return (
    <span className="orders-tags-line">
      {tags.slice(0, TAGS_LINE_MAX_VISIBLE).map((tag) => (
        <OrderTagChip key={tag.id} tag={tag} small />
      ))}
      {tags.length > TAGS_LINE_MAX_VISIBLE ? (
        /* The hidden names ride on `title` for a pointer and on sr-only
           text for a screen reader — `aria-label` on a bare `<span>` is
           prohibited on the generic role and dropped by some readers. */
        <span
          className="orders-more-count"
          title={moreTagsText}
        >
          <span aria-hidden="true">+{tags.length - TAGS_LINE_MAX_VISIBLE}</span>
          <span className="sr-only">
            {moreTagsText}
          </span>
        </span>
      ) : null}
    </span>
  );
}

/**
 * The order reference exactly as this cell renders it, and the Copy button's
 * words. Exported so the orders list's products menu shows the same
 * pill without a second copy of the rules.
 *
 * Trim what is RENDERED, not just what is tested: a padded order number would
 * otherwise reach the DOM and the `title` verbatim, and accessible-name
 * normalisation hides that from a `getByRole` assertion.
 *
 * Copy writes the INTERNAL id, so the button must say so. Naming it after the
 * order number alone made it assert one identifier while delivering another -
 * an operator pasting into a marketplace search would get an `ol_order_...`
 * string the marketplace never issued. The row is still named, so a button
 * list distinguishes rows.
 */
export function orderRefLabels(
  orderId: string,
  orderNumber: string | null | undefined,
  copy: { copyForNumber: string; copyForId: string; copiedForNumber: string; copiedForId: string },
): { trimmedNumber: string | null; displayName: string; copyLabel: string; copiedLabel: string } {
  const trimmedNumber = orderNumber?.trim() || null;
  const displayName = trimmedNumber ? formatOrderRef(trimmedNumber) : shortenId(orderId);
  return {
    trimmedNumber,
    displayName,
    copyLabel: trimmedNumber
      ? interpolate(copy.copyForNumber, { number: trimmedNumber })
      : interpolate(copy.copyForId, { id: displayName }),
    copiedLabel: trimmedNumber
      ? interpolate(copy.copiedForNumber, { number: trimmedNumber })
      : interpolate(copy.copiedForId, { id: displayName }),
  };
}

/** Longest order number rendered verbatim before it reads as noise. */
const ORDER_REF_MAX_LENGTH = 18;

/**
 * Shorten a long order reference to a `head…tail` form so line 1 reads as a
 * reference; short numbers (most shops) pass through untouched.
 *
 * Exported since #2090: a surface that must render this identity as PLAIN TEXT
 * (the invoices mobile card, whose title and subtitle sit inside the row's own
 * `<Link>` and so cannot carry this cell's link and Copy button) needs the same
 * shortening, or an Allegro-sourced row prints a 36-character UUID on the card
 * while the desktop column shortens it.
 *
 * Absorbed from the Orders page's own `formatOrderRef` (which #2091 deletes) so
 * all three lists shorten identically. It is not optional cosmetics: Allegro's
 * `orderNumber` IS its `checkoutFormId`, a 36-character UUID, and
 * `buildOrderSummary` (#1995) hands Shipments and Invoices that value raw. CSS
 * ellipsis is not a substitute — it truncates from the right and drops the tail,
 * which is the disambiguating half of a UUID.
 *
 * The marketplace itself is conveyed by each list's own Channel column, so no
 * channel prefix is added here.
 */
export function formatOrderRef(orderNumber: string): string {
  if (orderNumber.length <= ORDER_REF_MAX_LENGTH) return orderNumber;
  return `${orderNumber.slice(0, 8)}…${orderNumber.slice(-6)}`;
}
