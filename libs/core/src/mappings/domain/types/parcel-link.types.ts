/**
 * Parcel link verdicts (#4739)
 *
 * A sales channel that links parcels by itself (`ChannelParcelLink`, #4692)
 * shows a parcel on its order only for a label from one of its carriers. This
 * decides, for one shipping connection, whether its labels link, so the
 * routing-rule editor, the label form and the routing API give one answer.
 *
 * The verdict reads only declarations: the channel names its carriers, and a
 * shipping provider names the carrier it buys labels from (`labelCarrier`) or
 * says that it is a broker (`shippingBroker`). No platform name is tested.
 *
 * Pure rule beside its type (the `*.types.ts` pure-rule exception).
 *
 * @module libs/core/src/mappings/domain/types
 */
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { ChannelParcelLink } from '@openlinker/core/orders/types';

/**
 * - `links`: the carrier is one that the channel names. No warning.
 * - `may-not-link`: a broker. The carrier of its label depends on the service,
 *   so the parcel may not appear. Never refused.
 * - `does-not-link`: another carrier, or one that declares nothing. The parcel
 *   will not appear.
 */
export const ParcelLinkVerdictValues = ['links', 'may-not-link', 'does-not-link'] as const;
export type ParcelLinkVerdict = (typeof ParcelLinkVerdictValues)[number];

export interface ParcelLinkCarrier {
  readonly connectionId: string;
  readonly verdict: ParcelLinkVerdict;
}

/** The answer for one order source. Empty when the source does not link parcels by itself. */
export interface ParcelLinkAssessment {
  readonly linksParcelsByItself: boolean;
  /** Delivery methods that only a linking carrier can deliver (`ChannelParcelLink`). */
  readonly carrierOnlyDeliveryMethods: readonly string[];
  /** Every shipping connection that is not archived, with its verdict. */
  readonly carriers: readonly ParcelLinkCarrier[];
}

export const NO_PARCEL_LINK: ParcelLinkAssessment = {
  linksParcelsByItself: false,
  carrierOnlyDeliveryMethods: [],
  carriers: [],
};

/** Whether the labels of a shipping provider link to an order of this channel. */
export function judgeParcelLink(
  channel: ChannelParcelLink,
  carrier: Pick<AdapterMetadata, 'labelCarrier' | 'shippingBroker'>,
): ParcelLinkVerdict {
  if (carrier.labelCarrier !== undefined && channel.labelCarriers.includes(carrier.labelCarrier)) {
    return 'links';
  }
  return carrier.shippingBroker === true ? 'may-not-link' : 'does-not-link';
}

/**
 * `true` when a route sends a method that only a linking carrier delivers to a
 * carrier whose labels do not link. A broker is never refused.
 */
export function isRefusedParcelLinkRoute(
  channel: ChannelParcelLink,
  sourceDeliveryMethodId: string,
  verdict: ParcelLinkVerdict,
): boolean {
  return (
    verdict === 'does-not-link' &&
    channel.carrierOnlyDeliveryMethods.includes(sourceDeliveryMethodId)
  );
}
