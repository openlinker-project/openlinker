/**
 * Own-shop packing answer (#4452)
 *
 * Browser-side reader for `Connection.config.ownShopOrdersBypassRouting`: the
 * operator's answer to "where do you pack orders from this shop?", `true`
 * meaning in the shop's own panel. The browser cannot import `@openlinker/core`
 * (#591), so this mirrors core's `readOwnShopOrdersBypassRouting`: only the
 * boolean `true` reads as set, so a mistyped value never claims a shop is
 * packed elsewhere when core would route its orders.
 *
 * @module features/connections/lib
 */

/** Config key holding the answer. Mirrors `OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY` in core. */
export const OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY = 'ownShopOrdersBypassRouting';

export function readOwnShopOrdersBypassRouting(
  config: Record<string, unknown> | null | undefined
): boolean {
  return config?.[OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY] === true;
}

/** The question's anchor, which the order page links to (`/connections/:id#…`). */
export const OWN_SHOP_PACKING_ANCHOR = 'own-shop-packing';

/** Whether the operator has answered at all (the key is a boolean). */
export function hasOwnShopPackingAnswer(
  config: Record<string, unknown> | null | undefined
): boolean {
  return typeof config?.[OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY] === 'boolean';
}

/**
 * Whether the question applies right now: the connection is a catalogue shop
 * that brings in orders, and OpenLinker routes orders. Mirrors the core rule's
 * `ProductMaster` precondition, so the question is never shown where the
 * answer would have no effect.
 */
export function isOwnShopPackingQuestionOpen(
  enabledCapabilities: readonly string[],
  omsRoutingOn: boolean
): boolean {
  return (
    omsRoutingOn &&
    enabledCapabilities.includes('ProductMaster') &&
    enabledCapabilities.includes('OrderSource')
  );
}
