/**
 * Single order fetch - view state (#4458)
 *
 * Pure derivations behind the "One order" scope of the sync dialog: what the
 * reserved slot shows, which badge the source status gets, and what the
 * primary button says and allows. Kept out of the component so each state is
 * testable without rendering the dialog.
 *
 * @module apps/web/src/features/sync-jobs/lib
 */
import { ApiError } from '../../../shared/api/api-error';
import type { SourceOrderPreview } from '../api/sync.api';

export type SingleOrderState =
  | { kind: 'empty' }
  | { kind: 'checking' }
  | { kind: 'notFound' }
  | { kind: 'lookupFailed' }
  | { kind: 'ready'; preview: SourceOrderPreview }
  | { kind: 'inProgress'; preview: SourceOrderPreview };

export interface SingleOrderQueryLike {
  data: SourceOrderPreview | undefined;
  error: unknown;
  isFetching: boolean;
}

export function deriveSingleOrderState(
  reference: string,
  query: SingleOrderQueryLike
): SingleOrderState {
  if (reference.trim() === '') return { kind: 'empty' };
  if (query.isFetching) return { kind: 'checking' };
  if (query.error) {
    // Only the source's own "no such order" is a not-found; anything else
    // (502, network) means we could not check, which must not read as "no order".
    const notFound =
      query.error instanceof ApiError && query.error.code === 'SOURCE_ORDER_NOT_FOUND';
    return { kind: notFound ? 'notFound' : 'lookupFailed' };
  }
  if (!query.data) return { kind: 'checking' };
  return query.data.activeJobId
    ? { kind: 'inProgress', preview: query.data }
    : { kind: 'ready', preview: query.data };
}

export type SourceOrderStatusKind = 'paid' | 'awaitingPayment' | 'cancelled';

/** The status badge for the source order, or null when the source said nothing we recognise. */
export function sourceOrderStatusKind(preview: SourceOrderPreview): SourceOrderStatusKind | null {
  if (preview.status === 'cancelled') return 'cancelled';
  if (preview.paymentStatus === 'awaiting' || preview.status === 'pending') return 'awaitingPayment';
  if (preview.paymentStatus === 'paid' || preview.paymentStatus === 'cod' || preview.status === 'processing') {
    return 'paid';
  }
  return null;
}

export type SingleOrderOutcome = 'add' | 'update' | 'cancelledAdd' | 'cancelledUpdate';

/** The sentence saying what the button will do to this order. */
export function singleOrderOutcome(preview: SourceOrderPreview): SingleOrderOutcome {
  const exists = preview.internalOrderId !== null;
  if (preview.status === 'cancelled') return exists ? 'cancelledUpdate' : 'cancelledAdd';
  return exists ? 'update' : 'add';
}

export type SingleOrderAction = 'fetch' | 'fetchAgain' | 'fetchAnyway';

export function singleOrderAction(state: SingleOrderState): { action: SingleOrderAction; enabled: boolean } {
  switch (state.kind) {
    case 'ready':
      return { action: state.preview.internalOrderId ? 'fetchAgain' : 'fetch', enabled: true };
    case 'lookupFailed':
      return { action: 'fetchAnyway', enabled: true };
    case 'inProgress':
      return { action: state.preview.internalOrderId ? 'fetchAgain' : 'fetch', enabled: false };
    default:
      return { action: 'fetch', enabled: false };
  }
}
