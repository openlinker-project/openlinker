/**
 * Fulfilment Routing Eligibility (#3487, epic #3460)
 *
 * Pure rules deciding whether an ingested order may be handed to the fulfilment
 * router at all, before any router is selected.
 *
 * Four rules live here, one per product decision in epic #3460: an order from
 * the operator's own shop (#3487), an order another system has been told to
 * ship (#3488), an order the product master already received before routing
 * was switched on (#3455) and an order its source asserts it ships itself
 * (#3636) all keep today's path.
 *
 * Each skip is also REPORTED, as one {@link FulfillmentRoutingSkipReason}
 * persisted on the order: the operator's question is always the same ("why is
 * this order not on the pack bench?"), so it gets one answer in one place
 * rather than a column per rule.
 *
 * Product decision (epic #3460): with the OMS on, an order placed in the
 * operator's OWN shop — the product master — is not routed. It stays in that
 * shop's back office and is packed there, exactly as it is today. Routing it
 * would put the same parcel on OpenLinker's pack bench as well, so the operator
 * could pack and ship it twice.
 *
 * Never `platformType`: a PrestaShop, WooCommerce or Shoper connection is
 * often both a product master and an `OrderSource`, and only the operator knows
 * whether it is the shop they pack in or one more sales channel (#4452), so the
 * own-shop rule reads their per-connection answer, whatever the platform is.
 *
 * @module libs/core/src/orders/domain/types
 */
import type { CoreCapability } from '@openlinker/core/integrations';
import {
  FULFILLMENT_PROCESSOR_KIND,
  type FulfillmentRoutingResolution,
} from '@openlinker/core/mappings';
import type { OrderSyncStatus } from './order-sync.types';

/**
 * Why OpenLinker deliberately did not route an order to the pack bench while
 * the OMS is on. `order_records.fulfillmentRoutingSkipReason`.
 *
 * NOT a hold: a skipped order follows today's path (it is mirrored to the
 * product master), which is what separates this from `fulfillmentBlockReason`,
 * whose every value means "held, not mirrored". Recorded only while a
 * connection claims A2 - with the OMS off nothing is routed, so there is
 * nothing to explain.
 */
export const FulfillmentRoutingSkipReasonValues = [
  /** The order was placed in the operator's own shop: a product master the operator marked as packed in the shop (#3487, #4452). */
  'own-shop-order',
  /** An ADR-012 rule routes its delivery method to another system (`omp_fulfilled`), #3488. */
  'shipped-by-other-system',
  /** The product master already received it before routing was switched on, #3455. */
  'mirrored-before-routing',
  /** The order's source (a marketplace) asserts it ships the order itself, #3636. */
  'source-fulfilled',
] as const;

export type FulfillmentRoutingSkipReason = (typeof FulfillmentRoutingSkipReasonValues)[number];

/**
 * Read-side coercion. The column is plain `text` with no check constraint, so a
 * value written by a newer release and then rolled back must read as "no
 * reason" rather than widening the union at runtime.
 */
export const isFulfillmentRoutingSkipReason = (
  value: unknown
): value is FulfillmentRoutingSkipReason =>
  typeof value === 'string' &&
  (FulfillmentRoutingSkipReasonValues as readonly string[]).includes(value);

/**
 * The capability a connection must hold to be the operator's own shop: the
 * shop whose catalogue OpenLinker mirrors. Necessary, never sufficient (#4452).
 */
const OWN_SHOP_CAPABILITY: CoreCapability = 'ProductMaster';

/**
 * The connection config key carrying the operator's answer to "where do you
 * pack orders from this shop?" (#4452). `true` means in the shop's own panel.
 */
export const OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY = 'ownShopOrdersBypassRouting';

/** The slice of a connection this rule reads. */
export interface RoutingEligibilityConnection {
  readonly id: string;
  readonly enabledCapabilities: readonly string[];
  readonly config?: unknown;
}

/**
 * Whether the operator said they pack this connection's orders in the shop
 * itself (#4452). Only the literal boolean `true` counts: absent, `false`, a
 * string, a number or a config that is not an object all read as `false`, so a
 * malformed value routes the order rather than silently skipping it.
 */
export function readOwnShopOrdersBypassRouting(config: unknown): boolean {
  if (typeof config !== 'object' || config === null) return false;
  return (config as Record<string, unknown>)[OWN_SHOP_ORDERS_BYPASS_ROUTING_KEY] === true;
}

/**
 * Whether the order was ingested through the operator's own shop (#3487,
 * narrowed by #4452).
 *
 * Own shop = the source connection has `ProductMaster` enabled AND the operator
 * answered that they pack its orders in that shop. `ProductMaster` alone used
 * to decide it, which skipped every order of a sales channel that also happens
 * to be the catalogue. The answer is the decision; `ProductMaster` stays a
 * precondition because the question is only shown for a catalogue shop, so an
 * answer the operator can no longer see must not keep skipping orders.
 *
 * Default (no answer, every connection that predates #4452): route. That is the
 * safe direction for the bug this fixes; the release step `own-shop-packing`
 * asks the operator of a genuinely own shop to answer once after the update.
 *
 * Resolved from the connection the order ARRIVED through, never from its lines:
 * a marketplace order whose products come from the shop is still a marketplace
 * order and is routed. The connection's status is deliberately NOT consulted:
 * an order that arrived through the shop is a shop order even while that
 * connection is disabled. A source connection absent from `connections` is not
 * an own shop.
 */
export function isOrderFromOwnShop(
  connections: readonly RoutingEligibilityConnection[],
  sourceConnectionId: string
): boolean {
  const source = connections.find((connection) => connection.id === sourceConnectionId);
  if (!source) return false;
  return (
    source.enabledCapabilities.includes(OWN_SHOP_CAPABILITY) &&
    readOwnShopOrdersBypassRouting(source.config)
  );
}

/** The slice of an ADR-012 routing resolution {@link isOrderShippedElsewhere} reads. */
export type RoutingEligibilityResolution = Pick<
  FulfillmentRoutingResolution,
  'processorKind' | 'source'
>;

/**
 * Whether the operator has said this order's delivery method is shipped by
 * another system (#3488): an ADR-012 rule for the order's `(source, delivery
 * method)` resolves to `omp_fulfilled`, so the parcel is packed and shipped
 * there and must not also appear on OpenLinker's pack bench.
 *
 * Only a matched RULE counts. `IFulfillmentRoutingService.resolve` answers
 * `omp_fulfilled` with `source: 'default'` for every order no rule covers, so
 * testing the kind alone would stop routing every order on an install that
 * never configured a rule - i.e. switch the OMS off while it reports itself on.
 *
 * `null` - the routing read failed - is not a positive answer here (this returns
 * `false`), but the CALLER must not route on it: `OrderIngestionService` skips
 * routing when the read failed, because routing on an unknown could ship a parcel
 * twice (#3496 review).
 *
 * A marketplace that asserts it fulfils its own order is covered by the source's
 * own assertion ({@link isOrderFulfilledBySource}, #3636), so this rule is no
 * longer the only coverage; for a marketplace that asserts nothing it still is.
 *
 * `processorAvailable` is deliberately not consulted. It reports whether OL can
 * drive the named processor, which says nothing about who ships the parcel; a
 * rule naming a disabled shop still says the shop ships it.
 */
export function isOrderShippedElsewhere(resolution: RoutingEligibilityResolution | null): boolean {
  return (
    resolution?.source === 'rule' &&
    resolution.processorKind === FULFILLMENT_PROCESSOR_KIND.OmpFulfilled
  );
}

/**
 * Whether the order's source asserts it ships the order itself (#3636), e.g.
 * Allegro One Fulfillment. Only a positive `true` counts: an absent flag means
 * "not asserted" and leaves routing unchanged.
 *
 * The source's statement is a fact, so it wins over an ADR-012 rule (which is
 * only configuration) and is checked without reading the routing rules.
 */
export function isOrderFulfilledBySource(order: { readonly fulfilledBySource?: boolean }): boolean {
  return order.fulfilledBySource === true;
}

/**
 * Whether the order was already created in a destination before routing was
 * switched on (#3455): at least one destination `syncStatus` row is `synced`.
 *
 * A routed order is never mirrored - the intercept holds it and no destination
 * row is written - so a `synced` row can only come from the path the order took
 * before routing applied to it. That invariant is enforced in
 * `OrderIngestionService.interceptFulfillmentRouting`, not here, and it is only
 * COMPLETE once #3503 holds every routing outcome (an unplaceable plan). Before
 * that, a refused plan falls through to the mirror, so a later re-poll would be
 * skipped with a reason ("mirrored before routing") that is false for it:
 * **#3503 is a merge prerequisite of this rule** (#3497 review). Note also that
 * #2397 permits a narrowed, non-empty fan-out that writes `syncStatus` rows, so
 * a future caller must not assume `synced` always means pre-routing. Routing it now would put a parcel the product
 * master already has (and may already have packed) on the pack bench as well,
 * and lower its stock a second time through #3453's decrement.
 *
 * Only `synced` counts, the same reading #2588's `alreadyProvisioned` makes:
 * `pending` (a hold withheld provisioning) and `failed` mean the destination
 * does NOT have the order, so routing it is the right answer.
 */
export function isOrderMirroredBeforeRouting(
  syncStatus: readonly Pick<OrderSyncStatus, 'status'>[] | null | undefined
): boolean {
  return syncStatus?.some((row) => row.status === 'synced') ?? false;
}
