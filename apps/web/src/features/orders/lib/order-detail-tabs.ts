/**
 * Order detail tabs (#4286, four tabs since #4378)
 *
 * The tab ids, the legacy deep-link anchors and tab ids each tab owns, and the one
 * resolver that turns the URL into an active tab. The selected tab lives in the
 * `?tab=` search param (URL state, per docs/frontend-architecture.md), and the
 * anchors the orders list and the shipments list already link to
 * (`#shipment`, `#invoicing`, `#packing`, `#order-raw-snapshot`) keep working by
 * mapping onto the tab that holds them.
 *
 * @module apps/web/src/features/orders/lib
 */

export const ORDER_DETAIL_TAB_IDS = [
  'overview',
  // Id kept from the old Shipping tab so `retryShipmentId` links and the header
  // "Generate label" button keep working; the tab is "Shipping and documents".
  'shipping',
  'returns',
  // #4526 - notes and technical data have their own tabs; History is the timeline alone.
  'notes',
  'history',
  'technical',
] as const;

export type OrderDetailTabId = (typeof ORDER_DETAIL_TAB_IDS)[number];

export const DEFAULT_ORDER_DETAIL_TAB: OrderDetailTabId = 'overview';

/**
 * Tab ids that existed before the four-tab layout -> the tab that now holds
 * their content, so a bookmark, an e2e spec or a list deep link still lands
 * somewhere sensible.
 */
export const LEGACY_TAB_ALIAS: Readonly<Record<string, OrderDetailTabId>> = {
  documents: 'shipping',
  packing: 'overview',
};

/** Anchor element id -> the tab whose panel contains it. */
const ANCHOR_TAB: Readonly<Record<string, OrderDetailTabId>> = {
  shipment: 'shipping',
  invoicing: 'shipping',
  packing: 'overview',
  hold: 'overview',
  'order-notes': 'notes',
  'order-raw-snapshot': 'technical',
};

export function isOrderDetailTabId(value: string | null | undefined): value is OrderDetailTabId {
  return value != null && (ORDER_DETAIL_TAB_IDS as readonly string[]).includes(value);
}

/** The tab a `?tab=` value names: a current id, or a legacy one through the alias map. */
export function tabForParam(value: string | null | undefined): OrderDetailTabId | null {
  if (isOrderDetailTabId(value)) return value;
  if (value != null && Object.prototype.hasOwnProperty.call(LEGACY_TAB_ALIAS, value)) {
    return LEGACY_TAB_ALIAS[value] ?? null;
  }
  return null;
}

export function tabForAnchor(anchorId: string): OrderDetailTabId | null {
  return ANCHOR_TAB[anchorId] ?? null;
}

/**
 * `?tab=` wins; otherwise a legacy anchor decides; otherwise the default. A
 * legacy `?tab=` id goes through `LEGACY_TAB_ALIAS`. A `retryShipmentId` deep link lands on Shipping, where the panel that consumes it lives.
 */
export function resolveOrderDetailTab(input: {
  tabParam: string | null;
  hash: string;
  hasRetryShipmentId: boolean;
}): OrderDetailTabId {
  const paramTab = tabForParam(input.tabParam);
  if (paramTab) return paramTab;
  const anchorTab = tabForAnchor(input.hash.replace(/^#/, ''));
  if (anchorTab) return anchorTab;
  if (input.hasRetryShipmentId) return 'shipping';
  return DEFAULT_ORDER_DETAIL_TAB;
}
