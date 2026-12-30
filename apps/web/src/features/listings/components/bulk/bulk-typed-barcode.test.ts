/**
 * Empik new-card checks for a barcode typed after Resolve and for card images
 * Empik cannot download (#4615).
 */
import { describe, expect, it } from 'vitest';
import type { ProductVariant } from '../../../products';
import {
  EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER,
  EMPIK_CARD_NO_DESCRIPTION_BLOCKER,
  EMPIK_CARD_NO_IMAGE_BLOCKER,
  EMPIK_NEW_CARD_NOTICE,
  empikOfferValidation,
} from '../empik/empik-offer-validation';
import {
  catalogueAnswerFor,
  imageUrlsForVariant,
  recomputeVariantBlockers,
  type PreflightContext,
} from './bulk-policy';
import type { BulkVariantRow, BulkWizardConfig, BulkWizardRow } from './bulk-wizard.types';

const TYPED_EAN = '5907436063553';

function makeVariant(over: Partial<BulkVariantRow> = {}): BulkVariantRow {
  const variant = {
    id: 'ol_variant_1',
    productId: 'prod_1',
    sku: 'OL-1',
    attributes: {},
    ean: null,
    gtin: null,
    price: 100,
  } as unknown as ProductVariant;
  return {
    variantId: 'ol_variant_1',
    variant,
    ean: null,
    distinguishingAttributes: {},
    masterStock: 4,
    masterPrice: 100,
    masterCurrency: 'PLN',
    included: true,
    blockers: [],
    resolvedCategoryId: 'cat-1',
    resolvedProductCardId: null,
    resolutionMethod: null,
    overriddenCard: null,
    mappingAgrees: false,
    categoryCandidates: [],
    override: { overrides: { ean: TYPED_EAN } },
    ...over,
  };
}

function makeRow(variant: BulkVariantRow, images: string[] = []): BulkWizardRow {
  return {
    productId: 'prod_1',
    product: { id: 'prod_1', name: 'Wkrętarka x2', images } as unknown as BulkWizardRow['product'],
    primaryVariant: variant.variant,
    variants: [variant],
    blockers: [],
    resolvedCategoryId: 'cat-1',
    resolvedProductCardId: null,
    resolutionMethod: null,
    masterPrice: null,
    masterStock: null,
    masterCurrency: null,
    categoryCandidates: [],
    override: {},
  };
}

const CONFIG: BulkWizardConfig = {
  connectionId: 'conn_1',
  platformParams: {},
  currency: 'PLN',
  pricingPolicy: { mode: 'use-master' },
  stockPolicy: { mode: 'use-master' },
  publishImmediately: true,
  generateDescription: false,
};

function blockers(row: BulkWizardRow, variant: BulkVariantRow, context: PreflightContext): string[] {
  return recomputeVariantBlockers(
    row,
    variant,
    CONFIG,
    new Map(),
    empikOfferValidation.validateRow,
    false,
    false,
    { catalogueConsulted: true, ...context },
  );
}

describe('catalogueAnswerFor', () => {
  it('should use the Resolve answer for the master barcode', () => {
    const variant = makeVariant({ override: {} });
    expect(catalogueAnswerFor(variant, { catalogueConsulted: true })).toEqual({
      consulted: true,
      matched: false,
    });
  });

  it('should count a typed barcode as consulted only once its own lookup answered for it', () => {
    const variant = makeVariant();
    const lookup = (state: 'pending' | 'card' | 'no-card' | 'unknown', ean = TYPED_EAN) => ({
      catalogueConsulted: true,
      typedBarcodeLookup: new Map([['ol_variant_1', { ean, state }]]),
    });

    expect(catalogueAnswerFor(variant, { catalogueConsulted: true })).toEqual({
      consulted: false,
      matched: false,
    });
    expect(catalogueAnswerFor(variant, lookup('pending'))).toEqual({ consulted: false, matched: false });
    expect(catalogueAnswerFor(variant, lookup('unknown'))).toEqual({ consulted: false, matched: false });
    expect(catalogueAnswerFor(variant, lookup('no-card'))).toEqual({ consulted: true, matched: false });
    expect(catalogueAnswerFor(variant, lookup('card'))).toEqual({ consulted: true, matched: true });
    expect(catalogueAnswerFor(variant, lookup('no-card', '5901234123457'))).toEqual({
      consulted: false,
      matched: false,
    });
  });
});

describe('Empik new-card checks for a typed barcode', () => {
  it('should raise the new-card checks once the typed barcode has no card', () => {
    const variant = makeVariant();
    const result = blockers(makeRow(variant), variant, {
      typedBarcodeLookup: new Map([['ol_variant_1', { ean: TYPED_EAN, state: 'no-card' }]]),
    });

    expect(result).toEqual(
      expect.arrayContaining([
        EMPIK_NEW_CARD_NOTICE,
        EMPIK_CARD_NO_IMAGE_BLOCKER,
        EMPIK_CARD_NO_DESCRIPTION_BLOCKER,
      ]),
    );
  });

  it('should raise none of them when the typed barcode has a card', () => {
    const variant = makeVariant();
    const result = blockers(makeRow(variant), variant, {
      typedBarcodeLookup: new Map([['ol_variant_1', { ean: TYPED_EAN, state: 'card' }]]),
    });

    expect(result).not.toContain(EMPIK_NEW_CARD_NOTICE);
    expect(result).not.toContain(EMPIK_CARD_NO_IMAGE_BLOCKER);
    expect(result).not.toContain(EMPIK_CARD_NO_DESCRIPTION_BLOCKER);
  });
});

describe('Empik card images the operator cannot reach', () => {
  const noCard: PreflightContext = {
    typedBarcodeLookup: new Map([['ol_variant_1', { ean: TYPED_EAN, state: 'no-card' }]]),
  };

  it('should block a card image on the operator machine', () => {
    const variant = makeVariant();
    const result = blockers(makeRow(variant, ['http://localhost:8080/img/p/1.jpg']), variant, noCard);

    expect(result).toContain(EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER);
  });

  it('should accept a public override in place of the master images', () => {
    const variant = makeVariant({
      override: {
        overrides: { ean: TYPED_EAN, imageUrls: ['https://cdn.example.com/bosch.jpg'] },
      },
    });
    const result = blockers(makeRow(variant, ['http://localhost:8080/img/p/1.jpg']), variant, noCard);

    expect(result).not.toContain(EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER);
    expect(result).not.toContain(EMPIK_CARD_NO_IMAGE_BLOCKER);
  });

  it('should not judge the component photos of a bundle it only counts', () => {
    const variant = makeVariant();
    expect(imageUrlsForVariant(makeRow(variant), variant, true)).toBeUndefined();
    expect(imageUrlsForVariant(makeRow(variant), variant, false)).toEqual([]);
    const result = blockers(makeRow(variant), variant, {
      ...noCard,
      bundleComponentImageCountByVariant: new Map([['ol_variant_1', 1]]),
    });
    expect(result).not.toContain(EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER);
    expect(result).not.toContain(EMPIK_CARD_NO_IMAGE_BLOCKER);
  });
});
