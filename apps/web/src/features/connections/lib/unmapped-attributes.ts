/**
 * Send unmapped attributes (#4711)
 *
 * Browser-side reader for `Connection.config.sendUnmappedAttributes`: whether a shop
 * receives product attributes that have no mapping and no rule. The browser cannot
 * import `@openlinker/core` (#591), so this mirrors core's
 * `readSendUnmappedAttributes`: only the boolean `true` reads as on.
 *
 * @module features/connections/lib
 */
export const SEND_UNMAPPED_ATTRIBUTES_CONFIG_KEY = 'sendUnmappedAttributes';

export function readSendUnmappedAttributes(
  config: Record<string, unknown> | null | undefined
): boolean {
  return config?.[SEND_UNMAPPED_ATTRIBUTES_CONFIG_KEY] === true;
}
