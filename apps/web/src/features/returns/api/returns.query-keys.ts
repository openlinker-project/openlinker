/**
 * Returns Query Keys
 *
 * @module apps/web/src/features/returns/api
 */
import type { ReturnFilters, ReturnPagination } from './returns.types';

export const returnsQueryKeys = {
  all: ['returns'] as const,
  list: (filters?: ReturnFilters, pagination?: ReturnPagination) =>
    ['returns', 'list', filters ?? {}, pagination ?? {}] as const,
  ingestionAvailability: () => ['returns', 'ingestion-availability'] as const,
  report: (days: number) => ['returns', 'report', days] as const,
  detail: (returnId: string) => ['returns', 'detail', returnId] as const,
  correctionProposal: (returnId: string) => ['returns', 'correction-proposal', returnId] as const,
  // #2383 — keyed by ORDER, not by return: one order spans many returns.
  orderEvents: (internalOrderId: string) => ['returns', 'order-events', internalOrderId] as const,
  // #3933 - the bundle price preview and the order-line suggestion, per LINE.
  bundlePreview: (returnId: string, lineId: string, selection: string) =>
    ['returns', 'bundle-preview', returnId, lineId, selection] as const,
  bundleRefundHint: (returnId: string) => ['returns', 'bundle-refund-hint', returnId] as const,
  orderLineSuggestion: (returnId: string, lineId: string) =>
    ['returns', 'order-line-suggestion', returnId, lineId] as const,
  // #2646 — keyed by RETURN. A distinct namespace from `orderEvents`: the two
  // reads answer different questions and an orphan has no order key at all.
  returnEvents: (returnId: string) => ['returns', 'return-events', returnId] as const,
  complaintRejectChoices: (returnId: string) =>
    ['returns', 'complaint-reject-choices', returnId] as const,
  // #4695 - the payment behind a refund that the channel accepted.
  refundPayment: (returnId: string) => ['returns', 'refund-payment', returnId] as const,
  // #4624 - the receive screen's parcel queue and one parcel's view, shared with the return page.
  receiveQueue: () => ['returns', 'receive-queue'] as const,
  receiveView: (returnId: string) => ['returns', 'receive-view', returnId] as const,
};
