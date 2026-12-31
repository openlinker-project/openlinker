/**
 * Channel parcel link (#4692, #4739)
 *
 * Some sales channels find an order's parcel by themselves, from the data on
 * the carrier's label, and take no tracking number from OpenLinker. Such a
 * channel links only the labels of some carriers. A parcel with a label from
 * another carrier never shows on the order, and the seller cannot repair it.
 *
 * The order source declares this on `OrderFulfillmentReadback`. Core reads the
 * declaration and never tests a platform name.
 *
 * Pure rule beside its type (the `*.types.ts` pure-rule exception).
 *
 * @module libs/core/src/orders/domain/types
 */

export interface ChannelParcelLink {
  /**
   * The carriers whose labels the channel links, in the canonical carrier
   * vocabulary (`KnownCarrier`: `'inpost'`). Core compares them with the
   * `labelCarrier` that a shipping provider declares in its manifest.
   */
  readonly labelCarriers: readonly string[];
  /**
   * Source delivery-method ids that only a carrier from `labelCarriers` can
   * deliver (InPost Buy: `'APM'`, the InPost locker). A new routing rule that
   * sends one of them to another carrier is refused.
   */
  readonly carrierOnlyDeliveryMethods: readonly string[];
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * The declaration, or `null` when the value is not one. A malformed value is
 * read as "no declaration", so a channel that OpenLinker cannot read keeps the
 * ordinary behaviour.
 */
export function readChannelParcelLink(value: unknown): ChannelParcelLink | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { labelCarriers, carrierOnlyDeliveryMethods } = value as Partial<ChannelParcelLink>;
  return isStringList(labelCarriers) && isStringList(carrierOnlyDeliveryMethods)
    ? { labelCarriers, carrierOnlyDeliveryMethods }
    : null;
}
