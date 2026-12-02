/**
 * The shipping-notice rows of a parcel (#4383)
 *
 * What each of the order's connections answered to "this order shipped", as the rows the
 * shared notice list renders. A state this build does not recognise reads as "no answer
 * yet" rather than an invented outcome; with no `channels` the source channel alone is
 * listed, unanswered.
 *
 * @module apps/web/src/features/bench/lib
 */
import type { ShippingNoticeRow } from '../../orders';
import type { BenchParcel } from '../api/bench-parcel.types';

const KNOWN_STATES = ['pending', 'ok', 'rejected', 'retry', 'unsupported'] as const;

export function toNoticeRows(
  parcel: Pick<BenchParcel, 'channels' | 'channel'>
): ShippingNoticeRow[] {
  const channels = parcel.channels ?? [];
  if (channels.length > 0) {
    return channels.map((entry) => ({
      connectionId: entry.connectionId,
      role: entry.role,
      state: (KNOWN_STATES as readonly string[]).includes(entry.state)
        ? (entry.state as (typeof KNOWN_STATES)[number])
        : null,
      at: entry.at,
    }));
  }
  return parcel.channel == null
    ? []
    : [{ connectionId: parcel.channel.connectionId, role: 'source', state: null }];
}
