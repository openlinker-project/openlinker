/**
 * Destination line id lookup (#4795)
 *
 * The one rule every order destination uses to find which of its products an
 * order line names. The shop's catalogue mappings come first, so a shop that is
 * the product's catalogue resolves exactly as before. Only when it has none are
 * the mappings of a publish read: a product OpenLinker published to the shop has
 * no catalogue mapping there, only the `ShopProduct` / `ShopProductVariant`
 * records the publish wrote. A publish keys those records on the variant, so a
 * line with no variant cannot use them.
 *
 * The answer reports the ids as stored and does not refuse anything: each
 * adapter decides what an incomplete answer means for its shop (a refused order,
 * or a line that is not linked to a product).
 *
 * @module libs/core/src/orders/application/services
 */
import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';

import type {
  DestinationLine,
  DestinationLineIds,
} from '../../domain/types/destination-line-ids.types';

/** Read the ids the destination on `connectionId` holds for `line`. */
export async function resolveDestinationLineIds(
  mappings: Pick<IdentifierMappingPort, 'getExternalIds'>,
  connectionId: string,
  line: DestinationLine
): Promise<DestinationLineIds> {
  const find = async (entityType: string, internalId: string): Promise<string | undefined> => {
    const externalIds = await mappings.getExternalIds(entityType, internalId);
    return externalIds.find((mapping) => mapping.connectionId === connectionId)?.externalId;
  };

  const productId = await find(CORE_ENTITY_TYPE.Product, line.productId);
  const variantId =
    line.variantId === undefined
      ? undefined
      : await find(CORE_ENTITY_TYPE.ProductVariant, line.variantId);
  if (productId !== undefined || variantId !== undefined) {
    return {
      source: 'catalogue',
      ...(productId === undefined ? {} : { productId }),
      ...(variantId === undefined ? {} : { variantId }),
    };
  }

  if (line.variantId === undefined) {
    return { source: 'none' };
  }
  const listingId = await find(CORE_ENTITY_TYPE.ShopProduct, line.variantId);
  const variantGrainId = await find(CORE_ENTITY_TYPE.ShopProductVariant, line.variantId);
  if (listingId === undefined && variantGrainId === undefined) {
    return { source: 'none' };
  }
  const parentListingId = await find(CORE_ENTITY_TYPE.ShopProduct, line.productId);
  return {
    source: 'published',
    ...(listingId === undefined ? {} : { listingId }),
    ...(parentListingId === undefined ? {} : { parentListingId }),
    ...(variantGrainId === undefined ? {} : { variantGrainId }),
  };
}
