/**
 * Offer Linking Types
 *
 * Public types for the offer-linking application service: link methods,
 * the per-batch lookup tables, and the per-offer linking result.
 *
 * @module libs/core/src/listings/application/types
 */
import type { OfferFeedItem } from '../../domain/types/offer-feed.types';
import type { UnlinkedOfferReason } from '../../domain/types/unlinked-offer.types';

/**
 * Offer-link method values
 *
 * Ordered as the linking fallback chain in `OfferLinkingService.linkOffer`:
 * externalRef → sku → ean → gtin.
 */
export const OfferLinkMethodValues = ['externalRef', 'sku', 'ean', 'gtin'] as const;

/**
 * Offer-link method type
 *
 * Derived union from `OfferLinkMethodValues`.
 */
export type OfferLinkMethod = (typeof OfferLinkMethodValues)[number];

/**
 * Pre-built per-batch lookup tables passed to `OfferLinkingService.linkOffer`.
 *
 * Map values: variant id when uniquely matched, `null` when ambiguous
 * (multiple candidates), absent key when no candidate exists.
 */
export interface OfferLinkingLookups {
  externalRefToVariantId: Map<string, string | null>;
  skuToVariantId: Map<string, string | null>;
  eanToVariantId: Map<string, string | null>;
  gtinToVariantId: Map<string, string | null>;
}

/** The feed names the offer, but the channel did not give its SKU and barcodes. */
export function isOfferDetailMissing(item: OfferFeedItem): boolean {
  return item.sku === undefined && item.ean === undefined && item.gtin === undefined;
}

/**
 * Why an offer has no product, in the words the operator surface uses.
 *
 * `linkReason` is what `OfferLinkingService` answered. It calls every miss
 * `no_deterministic_match`, also when there was nothing to compare.
 */
export function explainUnlinkedOffer(
  item: OfferFeedItem,
  linkReason: string | undefined,
  barcodesCompared: boolean
): UnlinkedOfferReason {
  switch (linkReason) {
    case 'ambiguous_external_ref':
    case 'ambiguous_sku':
      return 'ambiguous_sku';
    case 'ambiguous_ean':
    case 'ambiguous_gtin':
      return 'ambiguous_barcode';
    default: {
      const hasBarcode = Boolean(item.ean?.trim() || item.gtin?.trim());
      if (hasBarcode && !barcodesCompared) return 'catalogue_not_set';
      if (isOfferDetailMissing(item)) return 'details_not_read';
      const hasSku = Boolean(item.externalRef?.trim() || item.sku?.trim());
      return hasBarcode || hasSku ? 'no_match' : 'no_identifiers';
    }
  }
}

/**
 * Per-offer linking outcome.
 */
export interface OfferLinkingResult {
  status: 'linked' | 'skipped';
  internalVariantId?: string;
  linkMethod?: OfferLinkMethod;
  reason?: string;
}
