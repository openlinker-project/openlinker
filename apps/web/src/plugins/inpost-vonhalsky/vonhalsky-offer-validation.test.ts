/**
 * InPost Von Halsky offer validation tests
 */
import { afterEach, describe, expect, it } from 'vitest';
import { loadMessages } from '../../shared/i18n';
import { setActiveLocale } from '../../shared/i18n/active-locale';
import type { CategoryParameterLike, OfferRowValidationInput } from '../../shared/plugins';
import { isPublicImageUrl, plainTextLength, vonHalskyOfferValidation } from './vonhalsky-offer-validation';

const parameter = (id: string, required: boolean): CategoryParameterLike => ({
  id,
  name: id,
  type: 'string',
  required,
  restrictions: {},
});

const READY: OfferRowValidationInput = {
  title: 'Buty do biegania',
  description: `<p>${'Lekkie buty. '.repeat(10)}</p>`,
  imageCount: 1,
  imageUrls: ['https://shop.example.com/buty.jpg'],
  taxRate: '23',
  barcode: '5904959447006',
  needsProductParameters: false,
  willLinkProductCard: false,
  categoryParameters: [
    parameter('product.brand', true),
    parameter('product.manufacturerProductNumber', false),
    parameter('Kolor', true),
  ],
  suppliedParameters: [
    { id: 'product.brand', values: ['Acme'] },
    { id: 'Kolor', valuesIds: ['red'] },
  ],
};

const idsFor = (overrides: Partial<OfferRowValidationInput>): string[] =>
  vonHalskyOfferValidation.validateRow({ ...READY, ...overrides });

describe('vonHalskyOfferValidation', () => {
  afterEach(() => {
    setActiveLocale('en');
  });

  it('should pass a complete row', () => {
    expect(idsFor({})).toEqual([]);
  });

  it.each<[string, Partial<OfferRowValidationInput>, string[]]>([
    ['a long title', { title: 'a'.repeat(151) }, ['titleTooLong']],
    ['a short description', { description: '<p>Krótki opis</p>' }, ['descriptionTooShort']],
    ['no description', { description: null }, ['descriptionTooShort']],
    ['a long description', { description: 'a'.repeat(100_001) }, ['descriptionTooLong']],
    ['no image', { imageCount: 0, imageUrls: [] }, ['noImage']],
    ['a private image', { imageUrls: ['https://shop.example.com/a.jpg', 'http://10.0.0.2/a.jpg'] }, ['privateImage']],
    ['no brand', { suppliedParameters: [{ id: 'Kolor', valuesIds: ['red'] }] }, ['noBrand']],
    ['an empty attribute', { suppliedParameters: [{ id: 'product.brand', values: ['Acme'] }, { id: 'Kolor', values: [' '] }] }, ['missingAttributes']],
    ['no EAN and no manufacturer number', { barcode: null }, ['noEanOrMpn']],
    ['no tax rate', { taxRate: null }, ['noTaxRate']],
    ['an exempt tax rate', { taxRate: 'zw' }, ['taxRateNotSupported']],
  ])('should block %s', (_case, overrides, keys) => {
    expect(idsFor(overrides)).toEqual(keys.map((key) => `inpost-vonhalsky:${key}`));
  });

  it('should accept a manufacturer number in place of an EAN', () => {
    expect(
      idsFor({
        barcode: null,
        suppliedParameters: [
          ...(READY.suppliedParameters ?? []),
          { id: 'product.manufacturerProductNumber', values: ['MPN-1'] },
        ],
      }),
    ).toEqual([]);
  });

  it('should not judge what the wizard does not know yet', () => {
    expect(
      idsFor({
        description: undefined,
        imageUrls: undefined,
        taxRate: undefined,
        categoryParameters: undefined,
        suppliedParameters: undefined,
        barcode: undefined,
      }),
    ).toEqual([]);
  });

  it('should count the text of a description and not its markup', () => {
    expect(plainTextLength('<p class="lead">r&oacute;ż</p><!-- x --><p>a&nbsp;b</p>')).toBe('róż a b'.length);
    expect(plainTextLength('<ul><li>a</li><li>b</li></ul>')).toBe('- a - b'.length);
    expect(plainTextLength('<style>p { color: red }</style>')).toBe(0);
  });

  it.each([
    ['https://shop.example.com/a.jpg', true],
    ['http://shop.example.com/a.jpg', false],
    ['https://localhost/a.jpg', false],
    ['https://prestashop.local/a.jpg', false],
    ['https://[::1]/a.jpg', false],
    ['a.jpg', false],
  ])('should say whether InPost can download %s: %s', (url, expected) => {
    expect(isPublicImageUrl(url)).toBe(expected);
  });

  it.each(['en', 'pl'] as const)('should name each blocker and its fix in %s', async (locale) => {
    await loadMessages(locale);
    setActiveLocale(locale);
    for (const { label, describe: describeBlocker } of vonHalskyOfferValidation.blockers) {
      const copy = describeBlocker?.({});
      expect(label).not.toBe('');
      expect(copy?.title).toContain('InPost');
      expect(copy?.detail).not.toBe('');
    }
  });

  it('should list the missing attributes by name, without the brand', () => {
    const names = vonHalskyOfferValidation.missingParameterNames?.(READY.categoryParameters ?? [], []);
    expect(names).toEqual(['Kolor']);
    const attributes = vonHalskyOfferValidation.blockers.find(({ id }) => id.endsWith('missingAttributes'));
    expect(attributes?.describe?.({ missingParameterNames: names })).toMatchObject({ items: ['Kolor'] });
  });
});
