/**
 * Order Pricing Panel
 *
 * Pricing & tax breakdown for the order-detail page (#924). Composes the
 * existing line-items + totals panels, then surfaces the source-authoritative
 * tax treatment (`totals.taxTreatment`, already on the snapshot per #895/
 * ADR-014). Wording is treatment-aware: tax-inclusive totals read "gross",
 * tax-exclusive read "net" — never hardcoded.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement, ReactNode } from 'react';

import { Infotip, TimeDisplay } from '@openlinker/ui';
import { renderRich, useFormat, useMessages } from '../../../shared/i18n';
import type { OrderEditsView } from '../api/order-edit.types';
import type { OrderBundleLine } from '../api/orders.types';
import type { ParsedOrderItem, ParsedOrderTotals } from '../api/order-snapshot.schema';
import { OrderLineItemsPanel } from './order-line-items-panel';
import { OrderTotalsPanel } from './order-totals-panel';

interface OrderPricingPanelProps {
  items: ParsedOrderItem[];
  totals?: ParsedOrderTotals;
  /** Enables the cost-at-order-time columns on the items table (#3588). */
  internalOrderId?: string;
  /** The order beside the channel's record (#3544). Present only on an edited order. */
  edits?: OrderEditsView | null;
  /** Display name of the source connection, for "the buyer paid X on <channel>". */
  channelName?: string | null;
  /** The bundle lines with their frozen components (#3624). */
  bundleLines?: readonly OrderBundleLine[];
  /** The connection issuing the sales document, once there is one (#3940). */
  documentConnectionId?: string | null;
  /** Opens a product's peek from its line (#4286). */
  onOpenProduct?: (productId: string) => void;
  /** The issued document's number ("PA 18/2026"), for the "on the document" line under a bundle. */
  documentNumber?: string | null;
  /** Extra content under a line's name, e.g. the unmatched-product badge (#4461). */
  lineExtra?: (item: ParsedOrderItem) => ReactNode;
}

/** The API reports the epoch when no operator edit stamped the overlay (a system-added gift only); that is "never edited", not 1 Jan 1970. */
function hasEditInstant(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const time = Date.parse(iso);
  return Number.isFinite(time) && time > 0;
}

export function OrderPricingPanel({
  items,
  totals,
  internalOrderId,
  edits,
  channelName,
  bundleLines,
  documentConnectionId,
  onOpenProduct,
  documentNumber,
  lineExtra,
}: OrderPricingPanelProps): ReactElement {
  const copy = useMessages('orders').orderPricing;
  const format = useFormat();
  const bold = (text: string): ReactNode => <b>{text}</b>;
  const channelQuantities =
    edits && edits.lines.length > 0
      ? new Map(edits.lines.map((line) => [line.orderLineId, line.channelQuantity] as const))
      : undefined;
  const editedTotals = edits?.totals ?? null;
  const treatment = totals?.taxTreatment;
  const grossNet = treatment === 'inclusive' ? 'gross' : treatment === 'exclusive' ? 'net' : null;

  return (
    <div className="order-pricing">
      {items.length > 0 ? (
        <OrderLineItemsPanel
          items={items}
          totals={totals}
          internalOrderId={internalOrderId}
          channelQuantities={channelQuantities}
          bundleLines={bundleLines}
          documentConnectionId={documentConnectionId}
          onOpenProduct={onOpenProduct}
          documentNumber={documentNumber}
          lineExtra={lineExtra}
        />
      ) : null}

      {totals || grossNet || (edits && editedTotals) ? (
        <div className="order-pricing__summary">
          {/* What the figures are and what OpenLinker does with them, said once
              beside the totals rather than in two bands under the table (#4526). */}
          <div className="order-pricing__basis">
            {grossNet ? (
              <p className="order-pricing__basis-line">
                {copy.basis[grossNet]}
                <Infotip
                  ariaLabel={copy.infoLabel}
                  definitions={[
                    {
                      term: copy.priceTerm,
                      text: renderRich(
                        copy.pinsBuyerPaidPrice,
                        { b: bold },
                        { treatment: copy.treatment[grossNet] },
                      ),
                    },
                  ]}
                />
              </p>
            ) : null}
            {/* #4531 - only when the edit moved the amount: a free gift added by a
                promotion edits the lines but not what the buyer paid, and two equal
                figures side by side read as a contradiction. */}
            {edits && editedTotals && editedTotals.total !== editedTotals.channelTotal ? (
              <p className="order-pricing__note" data-testid="order-edit-pricing-note">
                {hasEditInstant(edits.editedAt)
                  ? renderRich(copy.editedOn, {
                      time: () => <TimeDisplay iso={edits.editedAt} format="datetime" />,
                    })
                  : null}
                {hasEditInstant(edits.editedAt) ? ' ' : null}
                {renderRich(
                  channelName ? copy.buyerPaidOnChannel : copy.buyerPaidOnSalesChannel,
                  { b: bold },
                  {
                    paid: format.money(editedTotals.channelTotal, editedTotals.currency),
                    total: format.money(editedTotals.total, editedTotals.currency),
                    channel: channelName ?? '',
                  },
                )}
              </p>
            ) : null}
          </div>
          {totals ? <OrderTotalsPanel totals={totals} editedTotals={editedTotals} /> : null}
        </div>
      ) : null}
    </div>
  );
}
