/**
 * Order Shop Choice (ADR-093)
 *
 * An account that says so sends each order to one shop, the one it names as its
 * source of products. Every other account keeps the older rule, every shop: the
 * name alone was there before and never decided about orders, so an update must
 * not read it as "stop sending to the others".
 *
 * Pure, and shared by the order sync and the connections map, so the drawn way
 * and the real one cannot differ.
 *
 * @module libs/core/src/orders/domain/types
 */
import type { Connection, ConnectionConfig } from '@openlinker/core/identifier-mapping';

/**
 * `config.orderDestination: 'none'` = "Bez sklepu" was chosen on the connections
 * page. Not the same as `catalogueMode: 'none'`, which existed before this rule
 * and says only that the account sells without a catalogue.
 */
export const ORDER_DESTINATION_CONFIG_KEY = 'orderDestination';
export const NO_ORDER_DESTINATION = 'none';
/**
 * Only the shop the account names; a shop's own orders stay in it. Written for
 * new connections and when an operator ticks it, never by an update.
 */
export const ONE_SHOP_ORDER_DESTINATION = 'one-shop';

export interface OrderShopAccount {
  readonly connectionId: string;
  readonly config: ConnectionConfig;
  /** A connection that keeps products and can take orders. A channel does not. */
  readonly isShop: boolean;
}

/**
 * Asked of the adapter, not of what is switched on: a shop whose orders import
 * was turned off is still a shop, and Amazon never is one.
 */
export function isOrderShop(
  enabledCapabilities: readonly string[],
  supportedCapabilities: readonly string[]
): boolean {
  return (
    enabledCapabilities.includes('ProductMaster') &&
    supportedCapabilities.includes('OrderProcessorManager')
  );
}

/**
 * A shop that gets orders or can get them again. One that is switched off counts:
 * it gets them again once it is back, so nobody may be told that it does not.
 */
export function canTakeOrders({
  status,
  enabledCapabilities,
}: Pick<Connection, 'status' | 'enabledCapabilities'>): boolean {
  return status !== 'archived' && enabledCapabilities.includes('OrderProcessorManager');
}

export type OrderShopChoice =
  /** Nobody asked for one shop: every shop, as always. */
  | { readonly kind: 'every-shop' }
  | { readonly kind: 'nowhere'; readonly reason: 'account-without-shop' | 'kept-in-source-shop' }
  /** This one. It may still turn out to be a source of products that takes no orders. */
  | { readonly kind: 'named'; readonly connectionId: string };

export function chooseOrderShop(account: OrderShopAccount): OrderShopChoice {
  const { config, connectionId, isShop } = account;
  if (config[ORDER_DESTINATION_CONFIG_KEY] === NO_ORDER_DESTINATION) {
    return { kind: 'nowhere', reason: 'account-without-shop' };
  }
  if (config[ORDER_DESTINATION_CONFIG_KEY] !== ONE_SHOP_ORDER_DESTINATION) {
    return { kind: 'every-shop' };
  }
  const named = config['catalogueMode'] === 'none' ? undefined : config['masterCatalogConnectionId'];
  if (typeof named === 'string' && named !== '' && named !== connectionId) {
    return { kind: 'named', connectionId: named };
  }
  return isShop ? { kind: 'nowhere', reason: 'kept-in-source-shop' } : { kind: 'every-shop' };
}
