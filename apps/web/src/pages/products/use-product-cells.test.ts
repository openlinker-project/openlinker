import { describe, expect, it } from 'vitest';
import type { Product } from '../../features/products/api/products.types';
import { needsFirstOffer } from './use-product-cells';

function product(overrides: Partial<Product>): Product {
  return { id: 'p1', name: 'Kawa', variantCount: 2, listingsCoverage: [], ...overrides } as Product;
}

describe('needsFirstOffer (#4558)', () => {
  it('should ask to publish a product with no offer on any channel', () => {
    expect(needsFirstOffer(product({}), 1)).toBe(true);
    expect(
      needsFirstOffer(
        product({ listingsCoverage: [{ connectionId: 'c1', platformType: 'allegro', listedVariants: 0 }] }),
        1,
      ),
    ).toBe(true);
  });

  it('should not ask to publish when the product has an offer on one channel, even partly', () => {
    expect(
      needsFirstOffer(
        product({ listingsCoverage: [{ connectionId: 'c1', platformType: 'allegro', listedVariants: 1 }] }),
        2,
      ),
    ).toBe(false);
  });

  it('should ask to publish when the only destinations are shops', () => {
    // The caller counts every publish destination, marketplace or shop; one shop is enough.
    expect(needsFirstOffer(product({}), 1)).toBe(true);
  });

  it('should not ask to publish without any destination or a known variant count', () => {
    expect(needsFirstOffer(product({}), 0)).toBe(false);
    expect(needsFirstOffer(product({ variantCount: 0 }), 1)).toBe(false);
    expect(needsFirstOffer(product({ variantCount: undefined }), 1)).toBe(false);
  });
});
