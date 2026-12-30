/**
 * Refund Payment Capabilities (#4695, ADR-056)
 *
 * Two optional sub-capabilities of `OrderSourcePort` for a source that accepts a
 * refund first and pays it later (InPost Von Halsky):
 *
 *   - `RefundPaymentReader` reads the state of that payment. It moves nothing.
 *   - `RefundPaymentRetrier` asks the source to try a declined payment again.
 *     **It moves money**, so an adapter offers it only where it also offers
 *     `RefundExecutor`: on a connection that opted in.
 *
 * Obligations of a retrier, for the same reasons as `RefundExecutor`: throw
 * `RefundPaymentRetryRefusedError` only when the source certainly did nothing,
 * and any other error when the result is unknown. Core starts it only for an
 * operator, only for a payment that reads as declined, and once per decline.
 *
 * Guard-only: narrow the dispatched `OrderSource` adapter with the guards.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */
import type { SourceRefundPayment, SourceRefundPaymentQuery } from '../../types/refund-payment.types';

export interface RefundPaymentReader {
  /** `null` when the source holds no refund for this return. */
  readRefundPayment(query: SourceRefundPaymentQuery): Promise<SourceRefundPayment | null>;
}

export interface RefundPaymentRetrier {
  /** Resolves when the source took the request. The result arrives later. */
  retryRefundPayment(input: { providerRefundId: string }): Promise<void>;
}

export function isRefundPaymentReader<T extends object>(
  adapter: T
): adapter is T & RefundPaymentReader {
  return typeof (adapter as Partial<RefundPaymentReader>).readRefundPayment === 'function';
}

export function isRefundPaymentRetrier<T extends object>(
  adapter: T
): adapter is T & RefundPaymentRetrier {
  return typeof (adapter as Partial<RefundPaymentRetrier>).retryRefundPayment === 'function';
}
