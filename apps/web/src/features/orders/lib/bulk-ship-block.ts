/**
 * Bulk ship block (#4661)
 *
 * Why a selected order is left out of bulk dispatch and "send to packing". Read
 * from the status the API decided, so a bar never calls an order with only a
 * label "already shipped".
 *
 * @module apps/web/src/features/orders/lib
 */
import type { OrderRecord } from '../api/orders.types';

export const BULK_SHIP_BLOCK_VALUES = ['shipped', 'hasLabel', 'held', 'cancelled'] as const;
export type BulkShipBlock = (typeof BULK_SHIP_BLOCK_VALUES)[number];

export function bulkShipBlock(
  order: Pick<OrderRecord, 'displayStatus' | 'parcel' | 'fulfillmentState'>,
): BulkShipBlock | null {
  const kind = order.displayStatus?.kind;
  if (kind === 'off') return 'cancelled';
  if (kind === 'hold') return 'held';
  if (order.parcel?.status === 'generated') return 'hasLabel';
  const hasParcel = order.fulfillmentState === 'dispatched' || order.fulfillmentState === 'delivered';
  return kind === 'sent' || kind === 'done' || hasParcel ? 'shipped' : null;
}

/** How many orders each reason leaves out, in a fixed order, zeros dropped. */
export function countBulkShipBlocks(
  orders: readonly Parameters<typeof bulkShipBlock>[0][],
): { reason: BulkShipBlock; count: number }[] {
  const reasons = orders.map(bulkShipBlock);
  return BULK_SHIP_BLOCK_VALUES.map((reason) => ({
    reason,
    count: reasons.filter((r) => r === reason).length,
  })).filter(({ count }) => count > 0);
}
