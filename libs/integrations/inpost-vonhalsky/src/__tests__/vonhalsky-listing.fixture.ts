/**
 * InPost Von Halsky Listing Fixtures
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import type { CreateOfferCommand } from '@openlinker/core/listings';

export const VARIANT_ID = 'ol_variant_0123456789abcdef0123456789abcdef';
export const CATEGORY_ID = 'd8ec11ce-12ba-4fb7-be9a-249e679f4e67';
export const EAN = '5904959447006';
export const DESCRIPTION = 'Wygodne buty do biegania. '.repeat(5).trim();

/** A command that InPost accepts. */
export function createCommand(overrides: Partial<CreateOfferCommand> = {}): CreateOfferCommand {
  return {
    internalVariantId: VARIANT_ID,
    connectionId: 'connection-1',
    price: { amount: 199.99, currency: 'PLN' },
    stock: 7,
    publishImmediately: true,
    variantBarcode: EAN,
    taxRate: '23',
    parameters: [
      { id: 'product.brand', values: ['Acme'], section: 'product' },
      { id: 'color', valuesIds: ['option-red'], section: 'product' },
    ],
    ...overrides,
    overrides: {
      title: 'Buty do biegania',
      description: DESCRIPTION,
      categoryId: CATEGORY_ID,
      imageUrls: ['https://shop.example.com/img/buty.png'],
      ...overrides.overrides,
    },
  };
}
