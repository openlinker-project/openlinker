import {
  MUG,
  SHIRT,
  SHIRT_BLACK,
  SHIRT_BLACK_IMAGE,
  SHIRT_WHITE,
} from '../../../__tests__/baselinker-test-data';
import {
  mapBaselinkerProduct,
  mapBaselinkerSimpleVariant,
  mapBaselinkerVariant,
  mapBaselinkerVariantAttributes,
} from '../baselinker-product.mapper';

const ctx = { priceGroupId: 105, language: 'pl', currency: 'PLN' };

describe('mapBaselinkerProduct', () => {
  it('should map a live product row', () => {
    expect(mapBaselinkerProduct(MUG, '1', ctx, 'Domarex')).toEqual({
      name: 'Kubek ceramiczny Poranek 330 ml',
      sku: 'UI-SIMPLE-001',
      price: 29.9,
      currency: 'PLN',
      description: '<h2>Kubek Poranek</h2>',
      images: ['https://img.test/kubek-1.png', 'https://upload.cdn.baselinker.com/kubek-2.jpg'],
      features: [
        { name: 'Materiał', value: 'Ceramika' },
        { name: 'Pojemność', value: '330 ml' },
        { name: 'Producent', value: 'Domarex' },
      ],
      categories: ['202'],
      weight: 0.35,
    });
  });

  it('should order photos by position, not by their order in the answer', () => {
    const raw = { ...MUG, images: { '10': 'j', '2': 'b', '1': 'a' } };

    expect(mapBaselinkerProduct(raw, '1', ctx, null).images).toEqual(['a', 'b', 'j']);
  });

  it('should read a price of 0 as no price', () => {
    expect(mapBaselinkerProduct({ ...MUG, prices: { '105': 0 } }, '1', ctx, null).price).toBeNull();
  });

  it('should read no price from a group the product is not in', () => {
    expect(mapBaselinkerProduct(MUG, '1', { ...ctx, priceGroupId: 1 }, null).price).toBeNull();
  });

  it('should prefer the configured language and fall back to the default text', () => {
    const raw = {
      ...MUG,
      text_fields: { name: 'Kubek', 'name|en': 'Mug', description: 'Opis', 'description|en': '' },
    };

    const product = mapBaselinkerProduct(raw, '1', { ...ctx, language: 'en' }, 'Domarex');

    expect(product).toMatchObject({ name: 'Mug', description: 'Opis' });
    expect(product.features).toEqual([{ name: 'Manufacturer', value: 'Domarex' }]);
  });

  it('should not add a second manufacturer when the features name one', () => {
    const raw = { ...MUG, text_fields: { name: 'Kubek', features: { Marka: 'Acme' } } };

    expect(mapBaselinkerProduct(raw, '1', ctx, 'Domarex').features).toEqual([
      { name: 'Marka', value: 'Acme' },
    ]);
  });

  it('should survive the empty PHP lists and blanks Base sends for missing data', () => {
    const raw = { sku: ' ', ean: '', images: [], prices: [], text_fields: [], category_id: 0 };

    expect(mapBaselinkerProduct(raw, '42', ctx, null)).toEqual({
      name: 'product-42',
      sku: null,
      price: null,
      currency: 'PLN',
      description: null,
      images: null,
      features: [],
    });
  });
});

describe('Base variants', () => {
  it('should keep the photos a variant states itself and the attributes it was given', () => {
    const attributes = { Kolor: 'Czarny', Rozmiar: 'M' };

    expect(mapBaselinkerVariant(SHIRT_BLACK, SHIRT, 'ol_p', ctx, attributes)).toMatchObject({
      productId: 'ol_p',
      sku: 'BLK-M',
      ean: '2000000016504',
      price: 49.9,
      attributes,
      images: [SHIRT_BLACK_IMAGE],
    });
  });

  it('should not report photos a variant only inherits', () => {
    expect(mapBaselinkerVariant(SHIRT_WHITE, SHIRT, 'ol_p', ctx, null)).toMatchObject({
      attributes: null,
      images: null,
      price: 64.9,
    });
  });

  it('should take the weight and size of the product when the variant states 0', () => {
    expect(mapBaselinkerVariant(SHIRT_BLACK, SHIRT, 'ol_p', ctx, null)).toMatchObject({
      weight: 0.1,
      weightGrams: 100,
      lengthMm: 150,
      widthMm: 100,
      heightMm: 50,
    });
  });

  it('should describe the variants by their names when one of them states no parameters', () => {
    const rows = new Map([
      ['11', SHIRT_BLACK],
      ['12', SHIRT_WHITE],
    ]);

    expect(
      Object.fromEntries(
        mapBaselinkerVariantAttributes(SHIRT, rows, 'pl', {
          variantSeparator: ',',
          variantAxes: ['Kolor', 'Rozmiar'],
        }),
      ),
    ).toEqual({
      '11': { Kolor: 'Czarny', Rozmiar: 'M' },
      '12': { Kolor: 'Biały', Rozmiar: 'M' },
    });
    expect(
      Object.fromEntries(
        mapBaselinkerVariantAttributes(SHIRT, rows, 'pl', { variantSeparator: ',', variantAxes: [] }),
      ),
    ).toEqual({ '11': { Wariant: 'Czarny, M' }, '12': { Wariant: 'Biały, M' } });
  });

  it('should map a product without variants as its own variant', () => {
    expect(mapBaselinkerSimpleVariant(MUG, 'ol_p', ctx)).toEqual({
      productId: 'ol_p',
      sku: 'UI-SIMPLE-001',
      ean: '2000000000015',
      gtin: '2000000000015',
      attributes: null,
      images: null,
      price: 29.9,
      weight: 0.35,
      weightGrams: 350,
      lengthMm: 120,
      widthMm: 90,
      heightMm: 100,
    });
  });
});
