/**
 * Order next step (#4286)
 *
 * The one thing an operator should look at first on the order detail page,
 * derived from facts the page already holds. It names a tab to open and never
 * invents an action: every step points at a surface that already exists. When
 * nothing is wrong it returns `null` - the page shows no card rather than a
 * reassurance, because an unread source would make "all clear" a false claim.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { OrderDetailTabId } from './order-detail-tabs';

export type OrderNextStepKind =
  | 'failed-destinations'
  | 'on-hold'
  | 'document-blocked'
  | 'ship-by-overdue'
  | 'shipment-failed'
  | 'ready-to-ship'
  | 'products-unmatched';

export type OrderNextStepTone = 'error' | 'warning' | 'info';

export interface OrderNextStep {
  kind: OrderNextStepKind;
  tone: OrderNextStepTone;
  /** The tab that holds the surface to act in. */
  tab: OrderDetailTabId;
  /** Interpolation value for the copy (a count or a reason label). */
  value?: string | number;
}

export interface OrderNextStepInput {
  cancelled: boolean;
  failedDestinationCount: number;
  activeHoldLabel: string | null;
  /** An attention-worthy persisted sales-document block (not a manual-trigger one). */
  documentBlocked: boolean;
  shipByOverdue: boolean;
  /** Fulfilment state from the shipments read; `unavailable` and `dispatched` etc. never prompt. */
  fulfillment: 'not-shipped' | 'dispatched' | 'delivered' | 'failed' | 'unavailable';
  /** The order record is `ready` (not waiting for a product mapping, not deleted at the source). */
  recordReady: boolean;
  /** The source reports the order as not yet paid. */
  awaitingPayment: boolean;
  /** The shipments read finished, so `fulfillment` is a fact and not a default. */
  shipmentsLoaded: boolean;
  /** OpenLinker has a live own-carrier route, so a label can be generated here. */
  canGenerateLabel: boolean;
  /** #4461: a line matches no catalogue product, so nothing downstream runs yet. */
  productsUnmatched?: boolean;
}

/**
 * Every problem the page can name, highest priority first. The first one is the
 * Next step; the rest are the "Also" line and the "All issues" list (#4286).
 */
export function deriveOrderIssues(input: OrderNextStepInput): OrderNextStep[] {
  const issues: OrderNextStep[] = [];
  // Blocks the document, the shops and the stock at once, so it leads.
  if (input.productsUnmatched === true && !input.cancelled) {
    issues.push({ kind: 'products-unmatched', tone: 'warning', tab: 'overview' });
  }
  if (input.failedDestinationCount > 0) {
    issues.push({
      kind: 'failed-destinations',
      tone: 'error',
      // Where the per-destination sync status lives (#4526).
      tab: 'technical',
      value: input.failedDestinationCount,
    });
  }
  if (input.activeHoldLabel !== null) {
    issues.push({ kind: 'on-hold', tone: 'warning', tab: 'overview', value: input.activeHoldLabel });
  }
  if (input.documentBlocked) {
    issues.push({ kind: 'document-blocked', tone: 'warning', tab: 'shipping' });
  }
  if (input.cancelled) return issues;
  if (input.shipByOverdue && input.fulfillment === 'not-shipped') {
    issues.push({ kind: 'ship-by-overdue', tone: 'error', tab: 'shipping' });
  }
  if (input.fulfillment === 'failed') {
    issues.push({ kind: 'shipment-failed', tone: 'warning', tab: 'shipping' });
  } else if (
    input.fulfillment === 'not-shipped' &&
    // A held order is not ready to ship, whatever its label route says.
    input.activeHoldLabel === null &&
    input.recordReady &&
    !input.awaitingPayment &&
    input.shipmentsLoaded &&
    input.canGenerateLabel
  ) {
    // Only said when there is something the operator can actually do: a label to generate.
    issues.push({ kind: 'ready-to-ship', tone: 'info', tab: 'shipping' });
  }
  return issues;
}

/** The single most important step, or `null` when nothing needs attention. */
export function deriveOrderNextStep(input: OrderNextStepInput): OrderNextStep | null {
  return deriveOrderIssues(input)[0] ?? null;
}
