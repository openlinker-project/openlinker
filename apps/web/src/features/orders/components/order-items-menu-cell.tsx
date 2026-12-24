/**
 * Order items menu cell - the orders list's "Order" cell.
 *
 * The row leads with what was bought: the first product's photo and name, then
 * "and N other products". The order number and its Copy button moved into the
 * menu that opens from the photo or the name, styled like the account menu in
 * the top bar (`shell-user-chip__*`): the order pill on top, the buyer under it,
 * every line with its quantity and price, then "Open order".
 *
 * Orders-list only. Shipments and Invoices keep `OrderIdentityCell`; this cell
 * reuses its reference rules (`orderRefLabels`) and its marks and tags lines so
 * the two cannot describe one order in two ways.
 *
 * @module apps/web/src/features/orders/components
 */
import { useState, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronRightIcon,
  DropdownMenu,
  DropdownMenuAnimatedContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyValue,
  EntityLabel,
  ProductThumbnail,
} from '@openlinker/ui';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { productImageProxyPath, VariantThumbnail } from '../../products';
import type { ParsedOrderItem } from '../api/order-snapshot.schema';
import type { OrderTag } from '../api/orders.types';
import { OrderCellMarks, OrderCellTags, orderRefLabels } from './order-identity-cell';

/**
 * Where a line's picture comes from. The order's own `imageUrl` needs no
 * request, so it wins; otherwise the catalogue picture through the API image
 * proxy - the variant's own (which falls back to the product gallery
 * server-side), else the product's. `null` means a placeholder.
 */
export function orderItemImage(item: ParsedOrderItem): { kind: 'url' | 'proxy'; src: string } | null {
  if (item.imageUrl) return { kind: 'url', src: item.imageUrl };
  if (item.variantId) {
    return { kind: 'proxy', src: `/products/variants/${encodeURIComponent(item.variantId)}/images/0` };
  }
  if (item.productId) return { kind: 'proxy', src: productImageProxyPath(item.productId) };
  return null;
}

function OrderItemThumbnail({
  item,
  name,
  size,
}: {
  item: ParsedOrderItem | undefined;
  name: string;
  size: 'sm' | 'md';
}): ReactElement {
  const image = item ? orderItemImage(item) : null;
  return image?.kind === 'proxy' ? (
    <VariantThumbnail src={image.src} name={name} size={size} />
  ) : (
    <ProductThumbnail name={name} src={image?.src} size={size} />
  );
}

// The menu renders in a portal, yet React events still bubble through the React
// tree to the row, whose click opens the order peek.
const stopRowActivation = (event: SyntheticEvent): void => {
  event.stopPropagation();
};

export interface OrderItemsMenuCellProps {
  /** Internal OL order id: the menu's link target and what Copy writes. */
  orderId: string;
  orderNumber?: string | null;
  items: readonly ParsedOrderItem[];
  /** Currency of the line prices; without it a line shows its quantity only. */
  currency?: string;
  buyer?: string | null;
  city?: string | null;
  /** Fired when the order is opened from the menu (#1788 demo analytics). */
  onNavigate?: () => void;
  tags?: readonly Pick<OrderTag, 'id' | 'name' | 'color'>[];
  hasGift?: boolean;
  hasBundle?: boolean;
  /** A warning mark pinned to the photo's corner (#4531). */
  thumbnailBadge?: ReactNode;
  /**
   * How many lines the order has, when `items` holds only the first one
   * because the rest load on open (`OrderSummaryMenuCell`).
   */
  itemCount?: number;
  /** The products are still loading: the menu says so instead of listing them. */
  itemsLoading?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function OrderItemsMenuCell({
  orderId,
  orderNumber,
  items,
  currency,
  buyer,
  city,
  onNavigate,
  tags,
  hasGift = false,
  hasBundle = false,
  thumbnailBadge,
  itemCount,
  itemsLoading = false,
  onOpenChange,
}: OrderItemsMenuCellProps): ReactElement {
  const orders = useMessages('orders');
  const copy = orders.listPage.itemsMenu;
  const plural = usePlural();
  const format = useFormat();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  if (!orderId) return <EmptyValue />;

  const { trimmedNumber, displayName, copyLabel, copiedLabel } = orderRefLabels(
    orderId,
    orderNumber,
    orders.identityCell,
  );
  const first = items[0];
  const firstName = first?.name?.trim() || first?.sku?.trim() || null;
  const headline = firstName
    ? first && first.quantity > 1
      ? interpolate(copy.quantityName, { n: format.number(first.quantity), name: firstName })
      : firstName
    : displayName;
  const more = (itemCount ?? items.length) - 1;
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  const subline = [buyer, city].filter(Boolean).join(' · ');

  const openOrder = (): void => {
    onNavigate?.();
    void navigate(`/orders/${orderId}`);
  };

  return (
    <span className="order-cell orders-items-cell">
      <span className="orders-items-cell__main">
        <DropdownMenu
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            onOpenChange?.(next);
          }}
          modal={false}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="orders-items-trigger"
              aria-label={interpolate(copy.triggerAria, { ref: displayName })}
            >
              <OrderItemThumbnail item={first} name={firstName ?? displayName} size="md" />
              <span className="orders-items-trigger__text">
                <span className="orders-items-trigger__name" title={headline}>
                  {headline}
                </span>
                {more > 0 ? (
                  <span className="orders-items-trigger__more">{plural(more, copy.moreProducts)}</span>
                ) : null}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuAnimatedContent
            open={open}
            align="start"
            sideOffset={6}
            className="orders-items-menu"
            onClick={stopRowActivation}
            onPointerDown={stopRowActivation}
          >
            <DropdownMenuLabel className="orders-items-menu__head">
              <span className="shell-user-chip__identity">
                {/* The same pill as OrderIdentityCell: shortened number, the full
                    one on hover, Copy writes the internal id. */}
                <EntityLabel
                  id={orderId}
                  name={displayName}
                  showId={false}
                  copyLabel={copyLabel}
                  copiedLabel={copiedLabel}
                  nameTitle={trimmedNumber ?? orderId}
                  to={`/orders/${orderId}`}
                  onNavigate={onNavigate}
                />
                {subline ? <span className="shell-user-chip__menu-email">{subline}</span> : null}
                {hasBundle ? <OrderCellMarks orderId={orderId} hasGift={false} hasBundle /> : null}
              </span>
            </DropdownMenuLabel>
            {itemsLoading ? (
              <>
                <DropdownMenuSeparator />
                <div className="shell-user-chip__menu-section">
                  <div className="orders-items-menu__loading muted-text" role="status">
                    {copy.loading}
                  </div>
                </div>
              </>
            ) : items.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <div className="shell-user-chip__menu-section">
                  <div className="shell-user-chip__menu-section-label">
                    {interpolate(copy.productsSection, { n: format.number(units) })}
                  </div>
                  {items.map((item) => {
                    const name = item.name?.trim() || item.sku?.trim() || item.id;
                    return (
                      <div key={item.id} className="orders-items-menu__line">
                        <OrderItemThumbnail item={item} name={name} size="sm" />
                        <span className="orders-items-menu__name">
                          <span title={name}>{name}</span>
                          {item.sku && item.sku !== name ? (
                            <small className="mono">{item.sku}</small>
                          ) : null}
                        </span>
                        <span className="orders-items-menu__qty tabular">
                          {interpolate(copy.lineQuantity, {
                            n: format.number(item.quantity),
                            price: currency ? format.money(item.price, currency) : format.number(item.price),
                          })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="orders-items-menu__open" onSelect={openOrder}>
              {copy.open}
              <ChevronRightIcon size={14} />
            </DropdownMenuItem>
          </DropdownMenuAnimatedContent>
        </DropdownMenu>
        {thumbnailBadge ? (
          <span className="order-cell__thumb-badge orders-items-cell__badge">{thumbnailBadge}</span>
        ) : null}
      </span>
      {/* The bundle mark lives in the menu header: in the row it read as a second product name. */}
      <OrderCellMarks orderId={orderId} hasGift={hasGift} hasBundle={false} />
      <OrderCellTags tags={tags} />
    </span>
  );
}
