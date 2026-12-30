/**
 * PrestaShop Product Fields Policy
 *
 * What PrestaShop can store in the product fields a publish writes. Pure rules,
 * no requests: the publisher decides what to do with each answer.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher
 */
import { normalizeBarcode } from '@openlinker/core/products';

const REFERENCE_MAX_LENGTH = 64;

/** `Validate::isReference`. */
const REFERENCE_FORBIDDEN_CHARACTERS = /[<>;={}]/;

/**
 * Codes the webservice filter reads as its own syntax: `|` lists alternatives,
 * two numbers with a comma are a range, and a bracket makes it drop the filter
 * and answer with the whole collection.
 */
const FILTER_SYNTAX = /[|[\]]|^[\d.:\-\s]+,[\d.:\-\s]+$/;

/** The first PrestaShop version whose product `ean13` holds a GTIN-14. */
const FIRST_MAJOR_WITH_GTIN14 = 9;

/**
 * The fields that make a product a finished one a buyer can order. The
 * webservice stores a field left out as 0, which hides the price, disables the
 * cart button and marks the product as an unsaved draft.
 */
export const PRESTASHOP_ON_SALE_FIELDS = {
  state: '1',
  available_for_order: '1',
  show_price: '1',
  minimal_quantity: '1',
} as const;

/** Why PrestaShop cannot store this code as a product reference, or `null` when it can. */
export function findReferenceProblem(sku: string): { code: string; message: string } | null {
  // PrestaShop counts characters, not UTF-16 units.
  const length = Array.from(sku).length;
  if (length > REFERENCE_MAX_LENGTH) {
    return {
      code: 'SKU_TOO_LONG',
      message:
        `The SKU "${sku}" has ${length} characters, and PrestaShop stores at most ` +
        `${REFERENCE_MAX_LENGTH}. Shorten the SKU in the catalogue, then publish again.`,
    };
  }
  if (REFERENCE_FORBIDDEN_CHARACTERS.test(sku)) {
    return {
      code: 'SKU_INVALID_CHARACTERS',
      message:
        `The SKU "${sku}" has a character PrestaShop does not allow in a reference: ` +
        `< > ; = { }. Change the SKU in the catalogue, then publish again.`,
    };
  }
  return null;
}

/** Whether a webservice filter on this code matches the code itself. */
export function isSearchableReference(sku: string): boolean {
  return !FILTER_SYNTAX.test(sku);
}

/**
 * The digits to write into `ean13`, or `null` when the value is no barcode. A
 * GTIN-14 that starts with 0 is an EAN-13 with a padding digit, so it is
 * written as the EAN-13 every version stores.
 */
export function toPrestashopBarcode(barcode: string): string | null {
  const digits = normalizeBarcode(barcode);
  return digits !== null && digits.length === 14 && digits.startsWith('0')
    ? digits.slice(1)
    : digits;
}

/** Whether a shop on this version stores a 14-digit barcode on a product. */
export function storesGtin14(shopVersion: string | undefined): boolean {
  return Number.parseInt(shopVersion ?? '', 10) >= FIRST_MAJOR_WITH_GTIN14;
}
