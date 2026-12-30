/**
 * Why a shop product must not be linked to a variant (#4729)
 *
 * One rule in one place. The comparison ends by asking it for every suggestion at once,
 * and an approval asks it again for one row, because both sides may have changed since.
 *
 * The caller's query provides `l` (the `shop_product_links` row), `v` (the
 * `product_variants` row of the variant) and the connection id as `$1`. The platform type
 * is part of the only index that finds a mapping by its external id.
 *
 * - `linked-elsewhere`: a mapping already gives one of the ids to something else.
 * - `different-variants`: a publish sends the variants of one catalogue product as the
 *   choices of ONE shop product. A choice whose catalogue product has no other variant,
 *   variants of one product spread over several shop products, or one shop product that
 *   mixes several catalogue products would each make the next publish add a product.
 *
 * @module libs/core/src/listings/infrastructure/persistence/repositories
 */
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';

const PLATFORM = `(SELECT c."platformType" FROM "connections" c WHERE c."id" = $1)`;

/** Another row was matched to the same variant by a different code. */
export const SUGGESTED_BY_ANOTHER_ROW = `
  WHEN EXISTS (
    SELECT 1 FROM "shop_product_links" s
    WHERE s."connectionId" = $1 AND s."variantId" = l."variantId"
      AND s."status" = 'suggested' AND s."id" <> l."id"
  ) THEN 'several-in-shop'`;

function mappedByOutsideId(entityType: string, externalId: string, notTo: string): string {
  return `EXISTS (
    SELECT 1 FROM "identifier_mappings" m
    WHERE m."entityType" = '${entityType}' AND m."platformType" = ${PLATFORM}
      AND m."connectionId" = $1 AND m."externalId" = ${externalId} AND m."internalId" <> ${notTo}
  )`;
}

function mappedByOwnId(internalId: string, notTo: string): string {
  return `EXISTS (
    SELECT 1 FROM "identifier_mappings" m
    WHERE m."entityType" = '${CORE_ENTITY_TYPE.ShopProduct}' AND m."connectionId" = $1
      AND m."internalId" = ${internalId} AND m."externalId" IS DISTINCT FROM ${notTo}
  )`;
}

/** A `CASE` that answers a `ShopProductLinkReason` or NULL. `variant` is an SQL expression. */
export function linkObstacleSql(variant: string, extraCase = ''): string {
  return `CASE
  WHEN ${mappedByOwnId(variant, 'l."externalProductId"')}
    OR ${mappedByOwnId('v."productId"', 'l."externalParentProductId"')}
    OR ${mappedByOutsideId(CORE_ENTITY_TYPE.ShopProduct, 'l."externalProductId"', variant)}
    OR ${mappedByOutsideId(CORE_ENTITY_TYPE.ShopProduct, 'l."externalParentProductId"', 'v."productId"')}
    OR ${mappedByOutsideId(CORE_ENTITY_TYPE.ShopProductVariant, 'l."externalVariantId"', variant)}
    THEN 'linked-elsewhere'
  ${extraCase}
  WHEN l."externalParentProductId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "product_variants" o
    WHERE o."productId" = v."productId" AND o."id" <> v."id" AND o."isStale" = false
  ) THEN 'different-variants'
  WHEN EXISTS (
    SELECT 1 FROM "product_variants" o
    JOIN "shop_product_links" s ON s."connectionId" = $1 AND s."variantId" = o."id"
    WHERE o."productId" = v."productId" AND s."id" <> l."id"
      AND s."status" IN ('suggested', 'linked')
      AND s."externalParentProductId" IS DISTINCT FROM l."externalParentProductId"
  ) THEN 'different-variants'
  WHEN EXISTS (
    SELECT 1 FROM "shop_product_links" s
    JOIN "product_variants" o ON o."id" = s."variantId"
    WHERE s."connectionId" = $1 AND s."externalParentProductId" = l."externalParentProductId"
      AND s."status" IN ('suggested', 'linked') AND o."productId" <> v."productId"
  ) THEN 'different-variants'
END`;
}
