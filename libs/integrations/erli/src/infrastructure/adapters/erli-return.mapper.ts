/**
 * Erli returns mapper (#4624)
 *
 * Erli reports a return only inside its order (`returns[]` on
 * `GET /orders/{id}`), with no id and no status. The key OpenLinker uses is
 * built from source-stable coordinates, `erli:{orderId}:{index}` (the form
 * docs/architecture-overview.md § 22 records), and the buyer's bank account is
 * dropped before anything reaches core.
 *
 * Accepted weakness, named rather than hidden: if Erli ever reordered
 * `returns[]`, the index would point at a different return.
 *
 * @module libs/integrations/erli/src/infrastructure/adapters
 */
import type { IncomingReturn, IncomingReturnLine } from '@openlinker/core/returns';
import type { ErliOrder, ErliOrderReturn } from './erli-order.types';

const KEY_PREFIX = 'erli:';

export function erliReturnKey(orderId: string, index: number): string {
  return `${KEY_PREFIX}${orderId}:${index}`;
}

/** The order id and position a key names, or null for a key this adapter did not mint. */
export function parseErliReturnKey(key: string): { orderId: string; index: number } | null {
  if (!key.startsWith(KEY_PREFIX)) {
    return null;
  }
  const rest = key.slice(KEY_PREFIX.length);
  const separator = rest.lastIndexOf(':');
  if (separator <= 0) {
    return null;
  }
  const index = Number(rest.slice(separator + 1));
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }
  return { orderId: rest.slice(0, separator), index };
}

export function erliReturnKeysOf(order: ErliOrder): string[] {
  return (order.returns ?? []).map((_ret, index) => erliReturnKey(order.id, index));
}

export function mapErliReturn(order: ErliOrder, index: number): IncomingReturn | null {
  const ret = order.returns?.[index];
  if (ret === undefined) {
    return null;
  }
  const reason = typeof ret.reason === 'string' && ret.reason !== '' ? ret.reason : undefined;
  return {
    externalReturnId: erliReturnKey(order.id, index),
    externalOrderId: order.id,
    // Erli reports no status for a return; an empty status is the honest value.
    rawStatus: '',
    createdAt: typeof ret.created === 'string' ? ret.created : '',
    isTerminalAtSource: false,
    lines: (ret.items ?? []).map((item) => toLine(order, item, reason)),
    raw: withoutBankAccount(ret),
  };
}

function toLine(
  order: ErliOrder,
  item: { index: number; quantity?: number; quentity?: number },
  reason: string | undefined
): IncomingReturnLine {
  const orderItem = order.items[item.index];
  const quantity = item.quantity ?? item.quentity;
  return {
    ...(orderItem === undefined ? {} : { externalLineId: String(orderItem.id) }),
    ...(orderItem?.externalId ? { offerId: orderItem.externalId } : {}),
    ...(orderItem?.sku ? { sku: orderItem.sku } : {}),
    ...(orderItem?.name ? { name: orderItem.name } : {}),
    ...(orderItem === undefined ? {} : { unitPrice: orderItem.unitPrice / 100 }),
    quantity: typeof quantity === 'number' && Number.isFinite(quantity) ? quantity : 0,
    ...(reason === undefined ? {} : { reasonRaw: reason }),
    raw: item,
  };
}

function withoutBankAccount(ret: ErliOrderReturn): Omit<ErliOrderReturn, 'bankAccount'> {
  return {
    ...(ret.reason === undefined ? {} : { reason: ret.reason }),
    ...(ret.created === undefined ? {} : { created: ret.created }),
    ...(ret.items === undefined ? {} : { items: ret.items }),
  };
}
