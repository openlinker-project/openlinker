/**
 * Observed source payment method (#3774)
 *
 * One row of the discovery read behind the operator's payment-method map: a
 * native payment identifier a connection's orders actually carried, with how
 * often and how recently. The identifier is grouped on its NORMALISED form
 * (`normalizeSourcePaymentMethodKey`), so `PayU` and `payu ` are one row.
 *
 * @module libs/core/src/orders/domain/types
 */
export interface ObservedSourcePaymentMethod {
  /** Normalised (trimmed, lower-cased) native identifier. */
  readonly sourcePaymentMethod: string;
  readonly orderCount: number;
  /** Placement instant of the newest order carrying it. */
  readonly lastSeenAt: Date;
  /**
   * The source's display name for it, from the newest order that carried one
   * (#3775); `null` when no order did. Display only, never a key.
   */
  readonly label: string | null;
  /**
   * Orders with this identifier still reading `unknown` that a new map entry
   * would fill now (#3775): the {@link PaymentMethodFillCandidate} set.
   */
  readonly waitingCount: number;
}

/**
 * One order a new payment-map entry may fill (#3775): a ready order still
 * reading `unknown`, not cancelled, with no courier label and no sales
 * document yet. Only the fields the fill needs.
 */
export interface PaymentMethodFillCandidate {
  readonly internalOrderId: string;
  readonly total: number;
  readonly currency: string;
  readonly paymentStatus: string | null;
  readonly hasCodToCollect: boolean;
}
