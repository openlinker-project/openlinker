/**
 * PrestaShop variant-id coercion
 *
 * Resolves an OpenLinker external variant id (as stored in `identifier_mappings`,
 * looked up per connection) to a PrestaShop `id_product_attribute`. Simple
 * products carry a synthetic-variant marker (`product:<n>`) rather than a numeric
 * combination id; PrestaShop validates `id_product_attribute` as an unsigned int,
 * so any non-numeric / missing value must collapse to 0 ("no combination").
 *
 * Shared by the cart mapper (`mapCartCreate`) and the price-pinning path
 * (`pinLinePrices`) so the coercion cannot drift between the cart body and the
 * cart-scoped `specific_prices` rows (#923). Before this
 * was extracted, the mapper coerced but `pinLinePrices` forwarded the raw
 * `product:<n>` marker, which PrestaShop 400-rejected for every simple product.
 *
 * @module libs/integrations/prestashop/src/infrastructure/mappers
 * @see allocate-by-largest-remainder for the pure-helper file precedent
 */
export function toPrestashopProductAttributeId(raw: string | number | undefined): number {
  if (raw === undefined) {
    return 0;
  }
  const parsed = typeof raw === 'string' ? Number.parseInt(raw, 10) : raw;
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * The PrestaShop product id of an order line.
 *
 * The map is keyed by the OpenLinker product id when the shop's own catalogue
 * holds the product. A variant OpenLinker published as a shop product of its
 * own is keyed by the OpenLinker variant id instead, because two variants of
 * one product can then be two different shop products (#4773). The variant key
 * is asked first; the two id families are distinctly prefixed, so they never
 * collide in one map.
 *
 * Shared by the cart mapper and the price-pinning path, for the same reason as
 * {@link toPrestashopProductAttributeId}.
 */
export function externalProductIdOfLine(
  item: { productId: string; variantId?: string },
  externalProductIds: ReadonlyMap<string, string | number>
): string | number | undefined {
  return (
    (item.variantId !== undefined ? externalProductIds.get(item.variantId) : undefined) ??
    externalProductIds.get(item.productId)
  );
}
