/**
 * Product Not Found Error
 *
 * Domain error: an operator write or read addressed a product id OpenLinker has
 * no row for (#4370). The product-level sibling of `ProductVariantNotFoundError`,
 * so a caller maps it with `instanceof` rather than by reading the message.
 *
 * @module libs/core/src/products/domain/exceptions
 */
export class ProductNotFoundError extends Error {
  constructor(public readonly productId: string) {
    super(`Product not found: ${productId}`);
    this.name = 'ProductNotFoundError';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, ProductNotFoundError);
    }
  }
}
