/**
 * Shipping-notice moment (#4465)
 *
 * Browser-side reader for `Connection.config.shipping.trackingNoticeMoment`:
 * WHEN a sales channel gets the tracking number. `on-label` sends it as soon as
 * the label is bought; `on-handover` (the default, also for an absent or
 * mistyped value) waits until the carrier reports the pickup or the operator
 * clicks "Mark dispatched". The browser cannot import `@openlinker/core`
 * (#591), so the key names are mirrored and
 * `scripts/check-label-purchase-notify-mirror.mjs` keeps them equal to core's.
 *
 * @module features/connections/lib
 */

/** Namespace on `config`. Mirrors `SHIPPING_CONFIG_KEY` in core. */
export const SHIPPING_CONFIG_KEY = 'shipping';

/** Key inside the namespace. Mirrors `TRACKING_NOTICE_MOMENT_CONFIG_KEY` in core. */
export const TRACKING_NOTICE_MOMENT_CONFIG_KEY = 'trackingNoticeMoment';

/** In parcel order: the label comes before the handover. */
export const TrackingNoticeMomentValues = ['on-label', 'on-handover'] as const;
export type TrackingNoticeMoment = (typeof TrackingNoticeMomentValues)[number];

export function readTrackingNoticeMoment(
  config: Record<string, unknown> | null | undefined,
): TrackingNoticeMoment {
  const namespace = config?.[SHIPPING_CONFIG_KEY];
  if (typeof namespace !== 'object' || namespace === null || Array.isArray(namespace)) {
    return 'on-handover';
  }
  return (namespace as Record<string, unknown>)[TRACKING_NOTICE_MOMENT_CONFIG_KEY] === 'on-label'
    ? 'on-label'
    : 'on-handover';
}

/** A connection a sales channel lives on: it sources orders or receives copies of them. */
export function isShippingNoticeChannel(connection: { enabledCapabilities: readonly string[] }): boolean {
  return (
    connection.enabledCapabilities.includes('OrderSource') ||
    connection.enabledCapabilities.includes('OrderProcessorManager')
  );
}
