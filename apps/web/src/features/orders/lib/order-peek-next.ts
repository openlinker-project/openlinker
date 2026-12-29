/**
 * Order Peek Next Step (#4526)
 *
 * The pure decisions behind the order peek's next-step card and the
 * "Generate label" offer: which step an order is at, and whether a label may
 * be offered. The page maps a step kind to its icon and copy; keeping the
 * precedence here lets it be tested without rendering the list.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { FulfillmentRollupStateValue } from '../api/orders.types';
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

export const OrderPeekNextKindValues = [
  'cancelled',
  'attention',
  'delivered',
  'dispatched',
  'unpaid',
  'shop',
  'packed',
  'bench',
  'to-pack',
] as const;
export type OrderPeekNextKind = (typeof OrderPeekNextKindValues)[number];

export interface OrderPeekNextInput {
  cancelled: boolean;
  /** The order's health asks for attention (a failure, a deleted source, a missing mapping). */
  needsAttention: boolean;
  fulfillmentState: FulfillmentRollupStateValue | null | undefined;
  paymentStatus: PaymentStatus | undefined;
  /** A destination packs and ships the order itself. */
  ownedByDestination: boolean;
  packedAt: string | null | undefined;
  /** OpenLinker's pack bench reports a stage for it. */
  onPackBench: boolean;
}

/**
 * The step the order is at, first match wins: a cancelled or broken order says
 * so before anything else, a shipped one before payment, an unpaid one before
 * packing (nothing is packed for an order nobody paid), then who packs it.
 */
export function selectOrderPeekNextKind(input: OrderPeekNextInput): OrderPeekNextKind {
  if (input.cancelled) return 'cancelled';
  if (input.needsAttention) return 'attention';
  if (input.fulfillmentState === 'delivered') return 'delivered';
  if (input.fulfillmentState === 'dispatched') return 'dispatched';
  if (paymentBlocksDispatch(input.paymentStatus)) return 'unpaid';
  if (input.ownedByDestination) return 'shop';
  if (input.packedAt) return 'packed';
  if (input.onPackBench) return 'bench';
  return 'to-pack';
}
