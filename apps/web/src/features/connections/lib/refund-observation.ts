/**
 * Refund observation connection setting (#4767)
 *
 * Browser-side reader for `config.refundObservation`, the connection's own
 * choice about reading refunds made in the channel. Mirrors the core reader
 * `readRefundObservationSetting`: only a boolean is a choice, and anything else
 * (absent, `null`, a mistyped value) leaves the adapter's default in force,
 * which the API reports as `Connection.refundObservationDefault`.
 *
 * @module features/connections/lib
 */

/** Config key holding the setting. Mirrors `REFUND_OBSERVATION_CONFIG_KEY` in core. */
export const REFUND_OBSERVATION_CONFIG_KEY = 'refundObservation';

export function readRefundObservationSetting(
  config: Record<string, unknown> | null | undefined
): boolean | null {
  const raw = config?.[REFUND_OBSERVATION_CONFIG_KEY];
  return typeof raw === 'boolean' ? raw : null;
}

/** What the connection gets: its own choice, else the default the API reported. */
export function effectiveRefundObservation(
  setting: boolean | null | undefined,
  defaultOn: boolean
): boolean {
  return typeof setting === 'boolean' ? setting : defaultOn;
}
