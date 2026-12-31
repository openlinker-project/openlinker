/**
 * Channel write switches
 *
 * Two per-connection switches on a sales channel (#4775): does OpenLinker send
 * stock to it, and does it send prices to it. `config.sendStock` and
 * `config.sendPrices`. While a channel is moved over from another system
 * (Base), its offers are linked to OpenLinker products first and stock and
 * prices are sent only later, so both must be switchable without unlinking
 * anything.
 *
 * Both default ON. Only the literal `false` turns a switch off, so a missing
 * key, an explicit `null` (what the connection form writes for a cleared
 * value, #2016) and any unrecognised value keep today's behaviour. The service
 * validator refuses an unrecognised value on write, so a typo cannot read as
 * "on" silently.
 *
 * Every stock or price write to a channel reads these helpers: the quantity
 * write-back (`InventorySyncService`), the stale-offer pause, the cancellation
 * restore, the price-change detection and apply, the offer field update and
 * the offer / shop-product builders. A suppressed write is logged, never
 * dropped silently.
 *
 * Pure helpers (no I/O), the `readCatalogueMode` precedent.
 *
 * @module libs/core/src/identifier-mapping/domain/types
 */
import type { ConnectionConfig } from './connection.types';

/** Config key: does OpenLinker send stock to this channel. */
export const SEND_STOCK_CONFIG_KEY = 'sendStock';

/** Config key: does OpenLinker send prices to this channel. */
export const SEND_PRICES_CONFIG_KEY = 'sendPrices';

export const ChannelWriteSwitchKeyValues = [SEND_STOCK_CONFIG_KEY, SEND_PRICES_CONFIG_KEY] as const;
export type ChannelWriteSwitchKey = (typeof ChannelWriteSwitchKeyValues)[number];

function readSwitch(config: ConnectionConfig | null | undefined, key: ChannelWriteSwitchKey): boolean {
  if (!config) return true;
  return config[key] !== false;
}

/** True unless the channel's `config.sendStock` is exactly `false`. */
export function readSendsStock(config: ConnectionConfig | null | undefined): boolean {
  return readSwitch(config, SEND_STOCK_CONFIG_KEY);
}

/** True unless the channel's `config.sendPrices` is exactly `false`. */
export function readSendsPrices(config: ConnectionConfig | null | undefined): boolean {
  return readSwitch(config, SEND_PRICES_CONFIG_KEY);
}

/**
 * The switch keys whose stored value is present but not a boolean. Absent and
 * `null` mean "default" and are not invalid.
 */
export function findInvalidChannelWriteSwitches(
  config: ConnectionConfig | null | undefined
): ChannelWriteSwitchKey[] {
  if (!config) return [];
  return ChannelWriteSwitchKeyValues.filter((key) => {
    const raw = config[key];
    return raw != null && typeof raw !== 'boolean';
  });
}
