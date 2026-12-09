/**
 * Unmatched product id (#4280), browser mirror
 *
 * An order line from a connection with no catalogue (`catalogueMode: 'none'`)
 * carries a synthetic `productId` of the form `unmatched:<connectionId>:<offerId>`
 * instead of a real product. The browser cannot import `@openlinker/core`
 * (#591), so the one-line test is restated here.
 *
 * @module apps/web/src/features/orders/lib
 */
export function isUnmatchedProductId(productId: string | null | undefined): boolean {
  return typeof productId === 'string' && productId.startsWith('unmatched:');
}
