/**
 * Send Unmapped Attributes (#4711)
 *
 * Per-connection switch for a SHOP that products are published to: whether a
 * source attribute that no mapping and no rule uses is sent under its own name.
 * Off (the default) leaves such an attribute out.
 *
 * Off by default because turning it on changes what the shop receives for every
 * product published from then on.
 *
 * Pure helpers (no I/O), the `readCatalogueMode` precedent. Read from
 * `Connection.config`. Platform-neutral: nothing here names a shop.
 *
 * @module libs/core/src/identifier-mapping/domain/types
 */
import type { ConnectionConfig } from './connection.types';

export const SEND_UNMAPPED_ATTRIBUTES_CONFIG_KEY = 'sendUnmappedAttributes';

/** Only a literal `true` turns it on; a missing key, `null` and anything else read as off. */
export function readSendUnmappedAttributes(config: ConnectionConfig | null | undefined): boolean {
  return config?.[SEND_UNMAPPED_ATTRIBUTES_CONFIG_KEY] === true;
}

/**
 * Whether the key holds something other than a boolean. Such a value (`"true"`, `1`)
 * reads as off, so it is refused on write instead of quietly doing nothing.
 * Absent and `null` (a cleared value, #2016) are valid.
 */
export function isPresentButInvalidSendUnmappedAttributes(
  config: ConnectionConfig | null | undefined
): boolean {
  const raw: unknown = config?.[SEND_UNMAPPED_ATTRIBUTES_CONFIG_KEY];
  return raw != null && typeof raw !== 'boolean';
}
