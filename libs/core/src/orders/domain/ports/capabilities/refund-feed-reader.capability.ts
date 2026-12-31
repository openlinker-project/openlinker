/**
 * Refund Feed Reader Capability (#4695)
 *
 * Optional sub-capability of `OrderSourcePort` for a source whose order does not
 * change when it is refunded. The refund observation runs with an order sync, so
 * without this feed a refund made in the source's own panel would never start
 * one. The feed names the orders, and `RefundSourceReader` reads their refunds.
 *
 * An implementation must answer an unchanged list with ONE read, return only
 * SETTLED refunds, and throw when it cannot read far enough back, so that the
 * saved position never moves over a refund. On the first poll (`fromCursor`
 * null) it reports nothing and takes the current position.
 *
 * Guard-only, like the rest of the `OrderSource` sub-capabilities: narrow the
 * dispatched `OrderSource` adapter with {@link isRefundFeedReader}.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */
import type { RefundFeedInput, RefundFeedOutput } from '../../types/source-refund-feed.types';

export interface RefundFeedReader {
  listRefundFeed(input: RefundFeedInput): Promise<RefundFeedOutput>;
}

export function isRefundFeedReader<T extends object>(adapter: T): adapter is T & RefundFeedReader {
  return typeof (adapter as Partial<RefundFeedReader>).listRefundFeed === 'function';
}
