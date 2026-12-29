/**
 * Shoper native bundle mapper
 *
 * Reads the composition of a native Shoper bundle ("zestaw") off the
 * `GET /products/{id}` payload: `type` `"1"` marks the bundle and `children`
 * lists its components, each a `stock_id` (the variant id the product sync maps)
 * and `stock`, the units of that component in ONE bundle. Live-verified on shop
 * 898736 (2026-12-14): selling one bundle lowered the bundle and each child by
 * one, so the shop composes the bundle itself.
 *
 * @module libs/integrations/shoper/src/infrastructure/mappers
 */
import type { ExternalBundleComposition } from '@openlinker/core/products';

import type { ShoperProduct } from '../../domain/types/shoper-api.types';

/** Shoper's `type` for a native bundle. */
const SHOPER_BUNDLE_TYPE = '1';

const POSITIVE_INT = /^[1-9]\d*$/;

/**
 * The bundle's components, or `null` for an ordinary product. Throws when the
 * product IS a bundle but a component cannot be read: guessing a composition
 * would move the wrong stock.
 */
export function readShoperBundleComposition(product: ShoperProduct): ExternalBundleComposition | null {
  if (String(product.type ?? '') !== SHOPER_BUNDLE_TYPE) {
    return null;
  }
  const children = product.children ?? [];
  if (children.length === 0) {
    return null;
  }
  return {
    components: children.map((child) => {
      const productId = String(child.product_id);
      const stockId = String(child.stock_id);
      const units = String(child.stock);
      if (!POSITIVE_INT.test(productId) || !POSITIVE_INT.test(stockId) || !POSITIVE_INT.test(units)) {
        throw new Error(
          `Shoper bundle ${product.product_id} has an unreadable component ` +
            `(product_id=${productId}, stock_id=${stockId}, stock=${units})`,
        );
      }
      return { externalProductId: productId, externalVariantId: stockId, quantity: Number(units) };
    }),
  };
}
