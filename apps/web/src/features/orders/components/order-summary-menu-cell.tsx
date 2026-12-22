/**
 * Order summary menu cell - the orders-list "Order" menu for a row that holds
 * only an order summary, such as a parcel on the courier handover desk (#831).
 *
 * The trigger renders from the summary (first product with its picture, line count); the order
 * itself loads when the menu first opens, so a desk of thirty parcels sends no
 * order request until someone asks for one.
 *
 * @module apps/web/src/features/orders/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ordersQueryKeys } from '../api/orders.query-keys';
import { parseOrderSnapshot, type ParsedOrderItem } from '../api/order-snapshot.schema';
import { OrderItemsMenuCell } from './order-items-menu-cell';

export interface OrderSummaryMenuCellProps {
  orderId: string;
  orderNumber?: string | null;
  firstItemName?: string | null;
  /** The first line's picture: the snapshot's own, else the catalogue's. */
  firstItemImageUrl?: string | null;
  firstItemVariantId?: string | null;
  firstItemProductId?: string | null;
  itemCount?: number | null;
  buyer?: string | null;
  city?: string | null;
  /** A mark pinned to the photo's corner, e.g. why a carrier refused the parcel. */
  thumbnailBadge?: ReactNode;
}

export function OrderSummaryMenuCell(props: OrderSummaryMenuCellProps): ReactElement {
  const apiClient = useApiClient();
  const [wanted, setWanted] = useState(false);
  const order = useQuery({
    queryKey: ordersQueryKeys.detail(props.orderId),
    queryFn: () => apiClient.orders.getById(props.orderId),
    enabled: wanted && Boolean(props.orderId),
  });
  const parsed = order.data ? parseOrderSnapshot(order.data.orderSnapshot) : null;
  const firstOnly: ParsedOrderItem[] = props.firstItemName
    ? [
        {
          id: 'summary',
          quantity: 1,
          price: 0,
          name: props.firstItemName,
          imageUrl: props.firstItemImageUrl,
          variantId: props.firstItemVariantId,
          productId: props.firstItemProductId,
        },
      ]
    : [];

  return (
    <OrderItemsMenuCell
      orderId={props.orderId}
      orderNumber={props.orderNumber}
      items={parsed?.items ?? firstOnly}
      itemCount={parsed ? undefined : (props.itemCount ?? undefined)}
      itemsLoading={!parsed}
      currency={parsed?.totals?.currency}
      buyer={props.buyer}
      city={props.city}
      hasBundle={order.data?.hasBundle === true}
      thumbnailBadge={props.thumbnailBadge}
      onOpenChange={(open) => {
        if (open) setWanted(true);
      }}
    />
  );
}
