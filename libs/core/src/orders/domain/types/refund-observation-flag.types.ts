/**
 * Refund observation switch (#4100, #4767)
 *
 * Observing a source channel's refunds costs one extra channel call
 * (Allegro: `GET /payments/refunds`, up to ten pages) on every paid-order sync.
 * Whether a connection pays that cost is decided here, in this order:
 *
 *  1. `config.refundObservation` on the connection, when it is `true` or `false`.
 *  2. Otherwise on, when the adapter declares `refundObservationDefault: 'on'`
 *     (its order never shows a refund, so the read is the only way to see one).
 *  3. Otherwise on, when `OL_REFUND_OBSERVATION_ENABLED` is set for the process.
 *  4. Otherwise off.
 *
 * Every caller asks here; none reads the config key or the env itself. The env
 * flag is read by the process that asks, so the worker (which observes) and the
 * api (which reports the default to the connection page) must carry the same
 * value.
 *
 * @module libs/core/src/orders/domain/types
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { RefundObservationDefault } from '@openlinker/core/integrations';

export const REFUND_OBSERVATION_ENV_VAR = 'OL_REFUND_OBSERVATION_ENABLED';

/** Config key of the per-connection setting on `Connection.config`. */
export const REFUND_OBSERVATION_CONFIG_KEY = 'refundObservation';

type Env = Record<string, string | undefined>;
type ConnectionConfig = Connection['config'];

/** The global override: `true` / `1` turns the read on for every connection without a setting. */
export function isRefundObservationEnabled(env: Env = process.env): boolean {
  const raw = env[REFUND_OBSERVATION_ENV_VAR];
  return typeof raw === 'string' && ['true', '1'].includes(raw.trim().toLowerCase());
}

/**
 * The connection's own choice, or `null` when it made none. Only a boolean is a
 * choice: a missing key, `null` (a cleared setting) and any other type read as
 * "no choice", and the write path refuses the other types.
 */
export function readRefundObservationSetting(
  config: ConnectionConfig | null | undefined
): boolean | null {
  const raw = config?.[REFUND_OBSERVATION_CONFIG_KEY];
  return typeof raw === 'boolean' ? raw : null;
}

/** The key is present but neither a boolean nor `null`: a value the reader would ignore. */
export function isPresentButInvalidRefundObservation(
  config: ConnectionConfig | null | undefined
): boolean {
  const raw = config?.[REFUND_OBSERVATION_CONFIG_KEY];
  return raw != null && typeof raw !== 'boolean';
}

/**
 * What a connection without its own setting gets, or `null` when the adapter
 * declares nothing (it cannot read refunds, so there is no setting to show).
 */
export function resolveRefundObservationDefault(
  declared: RefundObservationDefault | undefined,
  env: Env = process.env
): boolean | null {
  if (declared === undefined) return null;
  return declared === 'on' || isRefundObservationEnabled(env);
}

/** Whether OpenLinker reads this connection's refunds; see the module header for the order. */
export function isRefundObservationOn(input: {
  config: ConnectionConfig | null | undefined;
  declared: RefundObservationDefault | undefined;
  env?: Env;
}): boolean {
  const setting = readRefundObservationSetting(input.config);
  if (setting !== null) return setting;
  const env = input.env ?? process.env;
  return input.declared === 'on' || isRefundObservationEnabled(env);
}
