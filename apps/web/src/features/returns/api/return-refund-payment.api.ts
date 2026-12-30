/**
 * Return refund payment API client (#4695)
 *
 * The payment behind a refund that the channel accepted and pays later. The
 * statuses arrive as strings, so a value this build does not know renders as
 * nothing instead of as a wrong claim about money.
 *
 * @module apps/web/src/features/returns/api
 */
export interface ReturnRefundPayment {
  /** `unsupported`, `none`, `unreadable`, `pending`, `refunded` or `declined`. */
  status: string;
  /** `available`, `sent` or `unavailable`. */
  retry: string;
  providerRefundId: string | null;
  changedAt: string | null;
  /** The channel's own code. */
  declineReason: string | null;
}

export interface ReturnRefundPaymentApi {
  getRefundPayment: (returnId: string) => Promise<ReturnRefundPayment>;
  retryRefundPayment: (returnId: string) => Promise<ReturnRefundPayment>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export function createReturnRefundPaymentApi(request: ApiRequest): ReturnRefundPaymentApi {
  const base = (returnId: string): string => `/returns/${encodeURIComponent(returnId)}/refund-payment`;
  return {
    getRefundPayment: (returnId) => request(base(returnId)),
    retryRefundPayment: (returnId) => request(`${base(returnId)}/retry`, { method: 'POST' }),
  };
}
