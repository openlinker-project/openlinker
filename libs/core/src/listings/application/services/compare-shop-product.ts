/**
 * Compare Shop Product (#4729)
 *
 * Which catalogue variant one shop product is, by the codes both sides carry. The order
 * and the "never guess" rule are `OfferLinkingService`'s: the SKU first, then the EAN or
 * GTIN, and a code that is on two things is no answer.
 *
 * Pure. What two rows mean for each other is decided after all rows are compared, in
 * `shop-product-link-obstacle.sql.ts`.
 *
 * @module libs/core/src/listings/application/services
 */
import { normalizeBarcode, normalizeToEan13 } from '@openlinker/core/products';

import type {
  LinkableVariant,
  ShopProductLinkDecision,
  ShopProductLinkMethod,
  UncomparedShopProduct,
} from '../../domain/types/shop-product-link.types';
import type { IOfferLinkingService } from '../interfaces/offer-linking.service.interface';

/**
 * The one form a barcode is stored and compared in. A UPC-A and a GTIN-14 with a leading
 * zero are the same number as an EAN-13, so they get its form. `null` for anything that
 * is not a barcode.
 */
export function toBarcodeKey(value: string | null | undefined): string | null {
  const digits = normalizeBarcode(value);
  if (digits === null) {
    return null;
  }
  return (
    normalizeToEan13(digits.length === 14 && digits.startsWith('0') ? digits.slice(1) : digits) ??
    digits
  );
}

/** Every form of a key a catalogue may hold, for a lookup in the database. */
export function barcodeForms(key: string): string[] {
  if (key.length !== 13) {
    return [key];
  }
  return key.startsWith('0') ? [key, key.slice(1), `0${key}`] : [key, `0${key}`];
}

export class LinkableVariantIndex {
  private readonly bySku = new Map<string, Set<string>>();
  private readonly byBarcode = new Map<string, Set<string>>();

  constructor(variants: readonly LinkableVariant[]) {
    for (const { variantId, sku, ean, gtin } of variants) {
      addTo(this.bySku, sku?.trim() || null, variantId);
      addTo(this.byBarcode, toBarcodeKey(ean), variantId);
      addTo(this.byBarcode, toBarcodeKey(gtin), variantId);
    }
  }

  find(method: ShopProductLinkMethod, code: string | null): string[] {
    const index = method === 'sku' ? this.bySku : this.byBarcode;
    return code === null ? [] : [...(index.get(code) ?? [])];
  }
}

export function compareShopProduct(
  product: UncomparedShopProduct,
  catalogue: LinkableVariantIndex,
  linking: IOfferLinkingService
): ShopProductLinkDecision {
  if (product.mappedVariantId !== null) {
    return { ...UNMATCHED, status: 'linked', variantId: product.mappedVariantId };
  }
  if (product.mappedToOther) {
    return { ...UNMATCHED, status: 'unclear', reason: 'linked-elsewhere' };
  }

  const skuHits = catalogue.find('sku', product.sku);
  const barcodeHits = catalogue.find('barcode', product.barcode);
  const result = linking.linkOffer(
    { offerId: product.externalProductId, sku: product.sku, ean: product.barcode },
    {
      externalRefToVariantId: new Map(),
      gtinToVariantId: new Map(),
      skuToVariantId: answerFor(product.sku, skuHits, product.sameSkuInShop),
      eanToVariantId: answerFor(product.barcode, barcodeHits, product.sameBarcodeInShop),
    }
  );
  // The first code the catalogue knows decides, whether it gave an answer or not.
  const method = skuHits.length > 0 ? 'sku' : 'barcode';
  const hits = method === 'sku' ? skuHits : barcodeHits;
  if (hits.length === 0) {
    return UNMATCHED;
  }
  if (result.status === 'linked') {
    return { ...UNMATCHED, status: 'suggested', method, variantId: hits[0] };
  }
  return {
    status: 'unclear',
    reason: hits.length > 1 ? 'several-in-catalogue' : 'several-in-shop',
    method,
    variantId: null,
    candidateVariantIds: hits,
  };
}

const UNMATCHED: ShopProductLinkDecision = {
  status: 'unmatched',
  reason: null,
  method: null,
  variantId: null,
  candidateVariantIds: [],
};

/** A lookup for `OfferLinkingService`: `null` marks a code that is on two things. */
function answerFor(
  code: string | null,
  hits: string[],
  sameInShop: number
): Map<string, string | null> {
  return code === null || hits.length === 0
    ? new Map<string, string | null>()
    : new Map([[code, hits.length === 1 && sameInShop === 1 ? hits[0] : null]]);
}

function addTo(index: Map<string, Set<string>>, code: string | null, variantId: string): void {
  if (code === null) {
    return;
  }
  const known = index.get(code);
  if (known) {
    known.add(variantId);
  } else {
    index.set(code, new Set([variantId]));
  }
}
