/**
 * A UUID for one send request. `crypto.randomUUID` exists only over https, and
 * OpenLinker also runs on plain http inside a shop's network;
 * `crypto.getRandomValues` exists on both.
 *
 * @module apps/web/src/features/buyer-messages/lib
 */
export function createRequestId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}
