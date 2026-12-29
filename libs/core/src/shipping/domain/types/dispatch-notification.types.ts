/**
 * Per-shop choice of WHEN a sales channel is told the parcel shipped (#4465).
 *
 * Buying a label and handing the parcel to the courier are two different acts,
 * and only the operator knows which one their buyers should read as "shipped".
 * A warehouse that prints labels in a morning batch and hands parcels over in
 * the afternoon has a window in which a label-time notice tells the buyer the
 * order shipped while the parcel is still on a bench - and a buyer who sees no
 * carrier movement for a day opens a case.
 *
 * The choice lives on the SALES CHANNEL connection, not on the carrier: before
 * #4465 the carrier's `notifyMarketplaceOnLabelPurchase` decided it for every
 * shop that carrier served. The manual "Mark dispatched" action sends at once
 * whatever the value is, so it is not a third option.
 *
 * @module domain/types
 * @see {@link readStockSafetyBuffer} for the config-coercion precedent this follows
 */
import type { ConnectionConfig } from '@openlinker/core/identifier-mapping';

/** Namespace on `Connection.config` holding shipping-workflow preferences. */
export const SHIPPING_CONFIG_KEY = 'shipping';

/** Key within that namespace, on a sales channel connection. */
export const TRACKING_NOTICE_MOMENT_CONFIG_KEY = 'trackingNoticeMoment';

/**
 * In parcel order: when the label is bought, or when the parcel is handed over
 * (the carrier reports the pickup or the operator clicks "Mark dispatched").
 */
export const TrackingNoticeMomentValues = ['on-label', 'on-handover'] as const;
export type TrackingNoticeMoment = (typeof TrackingNoticeMomentValues)[number];

/**
 * Read the channel's moment, defaulting to `'on-handover'`.
 *
 * Anything but a literal `'on-label'` reads as handover: telling a buyer
 * "shipped" early cannot be recalled, while telling them late only costs the
 * gap until the pickup report or the operator's click.
 */
export function readTrackingNoticeMoment(
  config: ConnectionConfig | null | undefined
): TrackingNoticeMoment {
  const namespace = config?.[SHIPPING_CONFIG_KEY];
  if (typeof namespace !== 'object' || namespace === null || Array.isArray(namespace)) {
    return 'on-handover';
  }
  return (namespace as Record<string, unknown>)[TRACKING_NOTICE_MOMENT_CONFIG_KEY] === 'on-label'
    ? 'on-label'
    : 'on-handover';
}
