/**
 * An exchange OpenLinker would not create, or could not be sure it created
 * (#4624 E5). `reason` is a closed code so the API maps it without reading the
 * message. The two in-doubt reasons keep the exchange claimed: the replacement
 * order may exist in the shop, so a retry must not create a second one.
 *
 * @module libs/core/src/returns/domain/exceptions
 */
export const ReturnExchangeRefusedReasonValues = [
  'already-exchanged',
  'already-refunded',
  'declined',
  'cancelled',
  'not-attributed',
  'order-unavailable',
  'product-without-price',
  // No return line is tied to an order line, so what came back is worth an unknown amount.
  'returned-value-unknown',
  'replacement-dearer',
  'shop-cannot-create-orders',
  'shop-refused',
  'shop-in-doubt',
  'record-failed',
  // Resolve was asked for an exchange that is not waiting on an answer.
  'not-in-doubt',
  'resolve-invalid',
  // "Not created" was answered while the shop may still be creating the order.
  'exchange-in-progress',
] as const;
export type ReturnExchangeRefusedReason = (typeof ReturnExchangeRefusedReasonValues)[number];

/** The reasons after which the replacement order may exist and the claim is kept. */
export const ReturnExchangeInDoubtReasonValues = [
  'shop-in-doubt',
  'record-failed',
] as const satisfies readonly ReturnExchangeRefusedReason[];

export class ReturnExchangeRefusedError extends Error {
  constructor(
    public readonly returnId: string,
    public readonly reason: ReturnExchangeRefusedReason,
    /** The shop's own words when it refused or failed the create. */
    public readonly providerMessage: string | null = null,
    /** The order the shop made, when it is known but not recorded. */
    public readonly externalOrderId: string | null = null
  ) {
    super(
      `Exchange for return ${returnId} refused: ${reason}${providerMessage ? ` (${providerMessage})` : ''}`
    );
    this.name = 'ReturnExchangeRefusedError';
  }

  get inDoubt(): boolean {
    return (ReturnExchangeInDoubtReasonValues as readonly string[]).includes(this.reason);
  }
}
