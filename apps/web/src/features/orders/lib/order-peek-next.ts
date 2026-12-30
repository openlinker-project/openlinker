/**
 * Label offer (#4526)
 *
 * May "Generate label" be offered? One rule for the list, the order header and
 * the shipping card, so none of them offers a label another refuses.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { PaymentStatus } from '../api/order-snapshot.schema';

/**
 * Payment states that block dispatch (#928). An allowlist of the states that
 * BLOCK, so a new backend value never silently blocks shipping until the
 * frontend adds it here.
 */
export const PAYMENT_BLOCKS_DISPATCH: ReadonlySet<PaymentStatus> = new Set(['awaiting', 'refunded']);

/** Does this payment state stop the order from being shipped? */
export function paymentBlocksDispatch(paymentStatus: PaymentStatus | undefined): boolean {
  return paymentStatus !== undefined && PAYMENT_BLOCKS_DISPATCH.has(paymentStatus);
}

export interface LabelOfferInput {
  /** The order's fulfilment state; the detail page also has `unavailable`, so any string. */
  fulfillmentState: string | null | undefined;
  cancelled: boolean;
  paymentStatus: PaymentStatus | undefined;
  /** OpenLinker routed the order to a live own-carrier route (#1799). */
  hasLiveCarrierRoute: boolean;
  /** The pack bench prints its own label (D46, #3482). Default false. */
  onPackBench?: boolean;
  /** A connection can buy a label at all. Default true. */
  hasShippingCapability?: boolean;
}

/**
 * May "Generate label" be offered? Never for an order the shipping card would
 * refuse, so the list, the header and the card agree (#4526).
 */
export function canOfferGenerateLabel(input: LabelOfferInput): boolean {
  return (
    input.fulfillmentState === 'not-shipped' &&
    !input.cancelled &&
    !(input.onPackBench ?? false) &&
    !paymentBlocksDispatch(input.paymentStatus) &&
    (input.hasShippingCapability ?? true) &&
    input.hasLiveCarrierRoute
  );
}
