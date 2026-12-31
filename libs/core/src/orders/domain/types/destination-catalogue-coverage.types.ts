/**
 * Destination catalogue coverage (#4455)
 *
 * Decides whether a destination knows ANY of an order's lines before the order
 * is mirrored there. A destination that knows none of them cannot create the
 * order: every shipped `OrderProcessorManagerPort` adapter resolves a line
 * through an identifier mapping on its own connection and throws when there is
 * none. Calling it anyway only manufactures a `failed` row nobody can fix,
 * because identifier-mapping uniqueness stops the operator from mapping a
 * foreign shop's product onto this one.
 *
 * "Knows" is deliberately the WIDEST reading, so the rule can only ever skip a
 * create that was certain to fail. Adapters disagree on which mapping they
 * need: Subiekt reads `Product`, and PrestaShop, WooCommerce, Shopify and
 * Shoper read the catalogue `Product` / `ProductVariant` and then the
 * `ShopProduct` / `ShopProductVariant` a publish left behind
 * (`resolveDestinationLineIds`, #4795), each keeping only the ids its shop can
 * use. Any of them on the destination counts. A published product that an
 * adapter cannot resolve therefore still fails loudly rather than disappearing
 * behind a neutral skip.
 *
 * Mixed orders (some lines known, some not) are NOT covered by the skip: they
 * stay an explicit failure, because a partial order on a destination is worse
 * than none.
 *
 * Pure-rule exception to "types only" (engineering-standards.md): the rule
 * changes together with the entity-type list it reads.
 *
 * @module domain/types
 */
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';

/** Mapping entity types that tie an OpenLinker PRODUCT id to a destination. */
export const PRODUCT_COVERAGE_ENTITY_TYPES: readonly string[] = [
  CORE_ENTITY_TYPE.Product,
  CORE_ENTITY_TYPE.ShopProduct,
];

/** Mapping entity types that tie an OpenLinker VARIANT id to a destination. */
export const VARIANT_COVERAGE_ENTITY_TYPES: readonly string[] = [
  CORE_ENTITY_TYPE.ProductVariant,
  CORE_ENTITY_TYPE.ShopProduct,
  CORE_ENTITY_TYPE.ShopProductVariant,
];

/** The part of an order line the coverage rule reads. */
export interface CoverageLine {
  productId: string;
  variantId?: string;
}

/** Connection ids holding any coverage mapping, keyed by OpenLinker internal id. */
export type KnownConnectionsById = ReadonlyMap<string, ReadonlySet<string>>;

/** Lines of the order the destination has no mapping for at all. */
export function countLinesUnknownToDestination(
  lines: readonly CoverageLine[],
  knownConnectionsById: KnownConnectionsById,
  destinationConnectionId: string
): number {
  const knows = (internalId: string | undefined): boolean =>
    internalId !== undefined &&
    (knownConnectionsById.get(internalId)?.has(destinationConnectionId) ?? false);
  return lines.filter((line) => !knows(line.productId) && !knows(line.variantId)).length;
}

/**
 * True only when the order has lines and the destination knows none of them.
 * An empty order is never skipped: there is nothing to judge, so the adapter
 * keeps the final word, as it always had.
 */
export function isOrderOutsideDestinationCatalogue(
  lines: readonly CoverageLine[],
  knownConnectionsById: KnownConnectionsById,
  destinationConnectionId: string
): boolean {
  return (
    lines.length > 0 &&
    countLinesUnknownToDestination(lines, knownConnectionsById, destinationConnectionId) ===
      lines.length
  );
}
