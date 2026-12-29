/**
 * Embedded Returns Reader Capability (#4624)
 *
 * Optional sub-capability of `OrderSourcePort` for a source that has no
 * returns feed and reports returns only inside the order (Erli: `returns[]` on
 * `GET /orders/{id}`, with no id and no status of its own). The adapter names
 * each return with a key it derives from source-stable coordinates
 * (`erli:{orderId}:{index}`), and `getReturn` on the same adapter hydrates
 * that key.
 *
 * Core asks it after each order sync and enqueues the ordinary per-return sync
 * for every key, so discovery, hydration and the status re-read all run on
 * the same path a feed-driven return takes. Guard-only and
 * advertised-without-dispatch, like `ReturnSourceReader`.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */
export interface EmbeddedReturnsReader {
  /** The keys of every return the source reports on this order, in its own order. */
  listReturnIdsForOrder(input: { externalOrderId: string }): Promise<string[]>;
}

export function isEmbeddedReturnsReader<T extends object>(
  adapter: T
): adapter is T & EmbeddedReturnsReader {
  return (
    typeof (adapter as Partial<EmbeddedReturnsReader>).listReturnIdsForOrder === 'function'
  );
}
