import type {
  LinkableVariant,
  UncomparedShopProduct,
} from '../../../domain/types/shop-product-link.types';
import {
  barcodeForms,
  compareShopProduct,
  LinkableVariantIndex,
  toBarcodeKey,
} from '../compare-shop-product';
import { OfferLinkingService } from '../offer-linking.service';

const EAN = '5901234123457';

function product(overrides: Partial<UncomparedShopProduct> = {}): UncomparedShopProduct {
  return {
    id: 'row',
    externalProductId: '10',
    sku: null,
    barcode: null,
    mappedVariantId: null,
    mappedToOther: false,
    sameSkuInShop: 1,
    sameBarcodeInShop: 1,
    ...overrides,
  };
}

function variant(variantId: string, codes: Partial<LinkableVariant> = {}): LinkableVariant {
  return { variantId, sku: null, ean: null, gtin: null, ...codes };
}

function compare(
  shopProduct: UncomparedShopProduct,
  catalogue: LinkableVariant[]
): ReturnType<typeof compareShopProduct> {
  return compareShopProduct(
    shopProduct,
    new LinkableVariantIndex(catalogue),
    new OfferLinkingService()
  );
}

describe('compareShopProduct', () => {
  it('should suggest the one variant with the same SKU', () => {
    expect(compare(product({ sku: 'A' }), [variant('v1', { sku: 'A' })])).toEqual({
      status: 'suggested',
      reason: null,
      method: 'sku',
      variantId: 'v1',
      candidateVariantIds: [],
    });
  });

  it('should use the barcode only when the catalogue does not know the SKU', () => {
    const catalogue = [variant('v1', { sku: 'A' }), variant('v2', { ean: EAN })];

    expect(compare(product({ sku: 'A', barcode: EAN }), catalogue)).toMatchObject({
      method: 'sku',
      variantId: 'v1',
    });
    expect(compare(product({ sku: 'X', barcode: EAN }), catalogue)).toMatchObject({
      method: 'barcode',
      variantId: 'v2',
    });
  });

  it('should be unclear and name every variant when the catalogue has the code twice', () => {
    const catalogue = [variant('v1', { sku: 'A', ean: EAN }), variant('v2', { sku: 'A' })];

    expect(compare(product({ sku: 'A', barcode: EAN }), catalogue)).toEqual({
      status: 'unclear',
      reason: 'several-in-catalogue',
      method: 'sku',
      variantId: null,
      candidateVariantIds: ['v1', 'v2'],
    });
  });

  it.each([
    ['SKU', { sku: 'A', sameSkuInShop: 2 }],
    ['barcode', { barcode: EAN, sameBarcodeInShop: 2 }],
  ])('should be unclear when the shop has the %s twice', (_code, codes) => {
    expect(compare(product(codes), [variant('v1', { sku: 'A', ean: EAN })])).toMatchObject({
      status: 'unclear',
      reason: 'several-in-shop',
      candidateVariantIds: ['v1'],
    });
  });

  it('should not match a code the shop repeats when the catalogue does not have it', () => {
    expect(compare(product({ sku: 'X', sameSkuInShop: 9 }), [])).toMatchObject({
      status: 'unmatched',
      reason: null,
    });
  });

  it('should count one variant once when its EAN and GTIN are the same number', () => {
    const catalogue = [variant('v1', { ean: EAN, gtin: `0${EAN}` })];

    expect(compare(product({ barcode: EAN }), catalogue)).toMatchObject({
      status: 'suggested',
      variantId: 'v1',
    });
  });

  it('should report what is linked already, whatever the codes say', () => {
    const catalogue = [variant('v1', { sku: 'A' })];

    expect(compare(product({ sku: 'A', mappedVariantId: 'v9' }), catalogue)).toMatchObject({
      status: 'linked',
      variantId: 'v9',
    });
    expect(compare(product({ sku: 'A', mappedToOther: true }), catalogue)).toMatchObject({
      status: 'unclear',
      reason: 'linked-elsewhere',
    });
  });
});

describe('toBarcodeKey', () => {
  it.each([
    [EAN, EAN],
    [` 590-1234-123457 `, EAN],
    [`0${EAN}`, EAN],
    ['012345678905', '0012345678905'],
    ['15901234123454', '15901234123454'],
    ['12345678', '12345678'],
    ['0', null],
    ['SKU-1', null],
    [null, null],
  ])('should read %s as %s', (value, expected) => {
    expect(toBarcodeKey(value)).toBe(expected);
  });

  it('should ask the catalogue for every form it may hold a code in', () => {
    expect(barcodeForms(EAN)).toEqual([EAN, `0${EAN}`]);
    expect(barcodeForms('0012345678905')).toEqual([
      '0012345678905',
      '012345678905',
      '00012345678905',
    ]);
    expect(barcodeForms('12345678')).toEqual(['12345678']);
  });
});
