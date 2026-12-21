/**
 * Commission Refund Claimer (#4624 E2, #2379)
 *
 * A marketplace that charges the seller a sales commission and gives it back
 * for a returned item when the seller files a claim (Allegro: "wniosek o
 * rabat transakcyjny", `POST /order/refund-claims`). A separate money flow from
 * the buyer refund: nothing here moves the buyer's money.
 *
 * Advertised-without-dispatch, like `ReturnDecliner`: resolved only by
 * narrowing the dispatched `OrderSource` adapter with
 * {@link isCommissionRefundClaimer}.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */

export interface CommissionRefundClaimCommand {
  /** The marketplace's own order id. */
  externalOrderId: string;
  /** The marketplace's own order-line id the claim is filed for. */
  sourceOrderLineId: string;
  /** Units the claim covers, at least 1. */
  quantity: number;
}

export const CommissionRefundClaimOutcomeValues = ['filed', 'already-claimed', 'refused'] as const;
export type CommissionRefundClaimOutcome = (typeof CommissionRefundClaimOutcomeValues)[number];

export interface CommissionRefundClaimResult {
  /**
   * `filed`: a new claim exists. `already-claimed`: the marketplace holds one
   * for this line already, which satisfies the intent. `refused`: it said no,
   * in `message`, and filed nothing.
   */
  outcome: CommissionRefundClaimOutcome;
  /** The marketplace's claim id, when it named one. */
  claimId: string | null;
  /** The claim's status verbatim, never interpreted. */
  status: string | null;
  /** The marketplace's own words, verbatim. */
  message: string | null;
}

export interface CommissionRefundClaimer {
  /**
   * File the claim. Throws only when the outcome is unknown (transport, 5xx);
   * a refusal is a `refused` result.
   */
  claimCommissionRefund(command: CommissionRefundClaimCommand): Promise<CommissionRefundClaimResult>;
}

export function isCommissionRefundClaimer<T extends object>(
  adapter: T
): adapter is T & CommissionRefundClaimer {
  return typeof (adapter as Partial<CommissionRefundClaimer>).claimCommissionRefund === 'function';
}
