/**
 * InPost Von Halsky Offer Proposal Mapper - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers/__tests__
 */
import { OfferCreateRejectedException, type CreateOfferCommand } from '@openlinker/core/listings';

import {
  CATEGORY_ID,
  createCommand,
  DESCRIPTION,
  EAN,
  VARIANT_ID,
} from '../../../__tests__/vonhalsky-listing.fixture';
import { toVonHalskyOfferProposal } from '../vonhalsky-offer-proposal.mapper';

function codesOf(cmd: CreateOfferCommand): string[] {
  try {
    toVonHalskyOfferProposal(cmd);
  } catch (error) {
    expect(error).toBeInstanceOf(OfferCreateRejectedException);
    return (error as OfferCreateRejectedException).errors.map(({ code }) => code);
  }
  return [];
}

const BRAND = { id: 'product.brand', values: ['Acme'], section: 'product' as const };

describe('toVonHalskyOfferProposal', () => {
  it('should build the whole offer', () => {
    expect(
      toVonHalskyOfferProposal(
        createCommand({
          parameters: [
            BRAND,
            { id: 'product.manufacturerProductNumber', values: ['MPN-1'], section: 'product' },
            { id: 'color', valuesIds: ['option-red'], section: 'product' },
            { id: 'length', values: [' 42 '], section: 'product' },
            { id: 'empty', values: [' '], section: 'product' },
          ],
          gpsr: { safetyInformation: { text: 'Nie dla dzieci' } },
        }),
      ),
    ).toEqual({
      externalId: VARIANT_ID,
      product: {
        name: 'Buty do biegania',
        description: DESCRIPTION,
        brand: 'Acme',
        categoryId: CATEGORY_ID,
        ean: EAN,
        manufacturerProductNumber: 'MPN-1',
        attributes: [
          { id: 'color', values: ['option-red'] },
          { id: 'length', values: ['42'] },
        ],
      },
      stock: { quantity: 7, unit: 'UNIT' },
      price: { grossPrice: { amount: 199.99, currency: 'PLN' }, taxRateInfo: '23%' },
      images: [{ fileName: 'buty.png', fileUrl: 'https://shop.example.com/img/buty.png', priority: 1 }],
      gpsr: { safetyInformation: 'Nie dla dzieci' },
    });
  });

  it('should send at most 20 images and give each a usable file name', () => {
    const imageUrls = Array.from({ length: 25 }, (_, index) => `https://shop.example.com/image?id=${index}`);
    const { images } = toVonHalskyOfferProposal(createCommand({ overrides: { imageUrls } }));
    expect(images).toHaveLength(20);
    expect(images[19]).toEqual({
      fileName: 'image-20.jpg',
      fileUrl: 'https://shop.example.com/image?id=19',
      priority: 20,
    });
  });

  it.each<[string, Partial<CreateOfferCommand>, string]>([
    ['no title', { overrides: { title: ' ' } }, 'TITLE_REQUIRED'],
    ['a long title', { overrides: { title: 'a'.repeat(151) } }, 'TITLE_TOO_LONG'],
    ['a short description', { overrides: { description: 'Krótki opis' } }, 'DESCRIPTION_TOO_SHORT'],
    ['no category', { overrides: { categoryId: undefined } }, 'CATEGORY_REQUIRED'],
    ['no brand', { parameters: [] }, 'BRAND_REQUIRED'],
    ['neither an EAN nor a manufacturer number', { variantBarcode: null }, 'EAN_OR_MPN_REQUIRED'],
    ['no tax rate', { taxRate: undefined }, 'TAX_RATE_REQUIRED'],
    ['an exempt tax rate', { taxRate: 'zw' }, 'TAX_RATE_NOT_SUPPORTED'],
    ['no image', { overrides: { imageUrls: [] } }, 'IMAGE_REQUIRED'],
    ['an image without https', { overrides: { imageUrls: ['http://shop.example.com/a.jpg'] } }, 'IMAGE_NOT_PUBLIC'],
    ['a local image', { overrides: { imageUrls: ['https://prestashop.local/a.jpg'] } }, 'IMAGE_NOT_PUBLIC'],
    ['a price in another currency', { price: { amount: 10, currency: 'EUR' } }, 'PRICE_NOT_VALID'],
    ['a draft with stock', { publishImmediately: false }, 'DRAFT_NOT_SUPPORTED'],
    ['a bundle', { productSet: [{ quantity: 2 }] as unknown as CreateOfferCommand['productSet'] }, 'BUNDLE_NOT_SUPPORTED'],
  ])('should refuse %s', (_case, overrides, code) => {
    expect(codesOf(createCommand(overrides))).toEqual([code]);
  });

  it('should name every problem at once', () => {
    expect(
      codesOf(createCommand({ parameters: [], taxRate: undefined, overrides: { imageUrls: [] } })),
    ).toEqual(['BRAND_REQUIRED', 'TAX_RATE_REQUIRED', 'IMAGE_REQUIRED']);
  });

  it('should accept a product without an EAN when it has a manufacturer number', () => {
    const { product } = toVonHalskyOfferProposal(
      createCommand({
        variantBarcode: null,
        parameters: [BRAND, { id: 'product.manufacturerProductNumber', values: ['MPN-1'], section: 'product' }],
      }),
    );
    expect(product).not.toHaveProperty('ean');
  });

  it('should list a sold out product with zero units', () => {
    const { stock } = toVonHalskyOfferProposal(createCommand({ stock: 0 }));
    expect(stock).toEqual({ quantity: 0, unit: 'UNIT' });
  });
});
