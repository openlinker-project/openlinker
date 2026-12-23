/**
 * Bulk policy helper - unit tests (#792 PR 3)
 *
 * @module apps/web/src/features/listings/components/bulk
 */
import { describe, expect, it } from 'vitest';
import type { BulkPerProductOverride } from '../../api/bulk-listings.types';
import type { OfferRowValidationInput } from '../../../../shared/plugins';
import { allegroOfferValidation } from '../allegro/allegro-offer-validation';
import {
  EMPIK_CARD_MISSING_PARAMETERS_BLOCKER,
  EMPIK_CARD_NO_IMAGE_BLOCKER,
  EMPIK_MISSING_EAN_BLOCKER,
  EMPIK_NEW_CARD_NOTICE,
  EMPIK_CARD_PACK_QUANTITY_NOTICE,
  empikOfferValidation,
} from '../empik/empik-offer-validation';
import {
  clampMarkupPercent,
  computeBlockers,
  computeResolvedPrice,
  bundleStock,
  computeResolvedStock,
  productCategoryIdOf,
  roundHalfUp,
  type ComputeBlockersInput,
  descriptionPresentFor,
} from './bulk-policy';

// #1096 - `needs-product-parameters` is emitted by Allegro's row validator
// (passed via `platformValidate`), not inline in `computeBlockers`. The blocker
// id is now namespaced.
const allegroValidate = allegroOfferValidation.validateRow;
const NEEDS_PARAMS = 'allegro:needs-product-parameters';
const TITLE_TOO_LONG = 'allegro:title-too-long';

const NO_OVERRIDE: BulkPerProductOverride = {};

describe('roundHalfUp', () => {
  it('rounds half up to 2 decimals', () => {
    expect(roundHalfUp(13.205)).toBe(13.21);
    expect(roundHalfUp(13.2)).toBe(13.2);
    expect(roundHalfUp(12 * 1.1)).toBe(13.2);
  });
});

describe('clampMarkupPercent', () => {
  it('clamps to [-100, 500]', () => {
    expect(clampMarkupPercent(-250)).toBe(-100);
    expect(clampMarkupPercent(900)).toBe(500);
    expect(clampMarkupPercent(10)).toBe(10);
  });
});

describe('computeResolvedPrice', () => {
  it('uses master verbatim under use-master', () => {
    expect(computeResolvedPrice({ mode: 'use-master' }, 12, NO_OVERRIDE)).toEqual({
      value: 12,
      source: 'master',
      blocker: null,
    });
  });

  it('blocks no-master-price under use-master when master is null', () => {
    expect(computeResolvedPrice({ mode: 'use-master' }, null, NO_OVERRIDE)).toEqual({
      value: null,
      source: 'master',
      blocker: 'no-master-price',
    });
  });

  it('applies markup half-up under markup', () => {
    expect(computeResolvedPrice({ mode: 'markup', percent: 10 }, 12, NO_OVERRIDE)).toEqual({
      value: 13.2,
      source: 'policy',
      blocker: null,
    });
  });

  it('blocks no-master-price under markup when master is null', () => {
    expect(computeResolvedPrice({ mode: 'markup', percent: 10 }, null, NO_OVERRIDE).blocker).toBe(
      'no-master-price'
    );
  });

  it('blocks no-master-price when a markup zeroes the price (e.g. -100%)', () => {
    const result = computeResolvedPrice({ mode: 'markup', percent: -100 }, 12, NO_OVERRIDE);
    expect(result.value).toBeNull();
    expect(result.blocker).toBe('no-master-price');
  });

  it('blocks no-master-price under use-master when master price is 0', () => {
    expect(computeResolvedPrice({ mode: 'use-master' }, 0, NO_OVERRIDE).blocker).toBe(
      'no-master-price'
    );
  });

  it('uses the flat amount verbatim and never blocks', () => {
    expect(computeResolvedPrice({ mode: 'flat', amount: 79 }, null, NO_OVERRIDE)).toEqual({
      value: 79,
      source: 'policy',
      blocker: null,
    });
  });

  it('lets a per-row price override win over the policy', () => {
    const override: BulkPerProductOverride = { price: { amount: 99, currency: 'PLN' } };
    expect(computeResolvedPrice({ mode: 'use-master' }, null, override)).toEqual({
      value: 99,
      source: 'override',
      blocker: null,
    });
  });
});

describe('computeResolvedStock', () => {
  it('uses master under use-master', () => {
    expect(computeResolvedStock({ mode: 'use-master' }, 3, NO_OVERRIDE)).toEqual({
      value: 3,
      source: 'master',
      blocker: null,
    });
  });

  it('blocks no-master-stock under use-master when the master reports 0', () => {
    expect(computeResolvedStock({ mode: 'use-master' }, 0, NO_OVERRIDE).blocker).toBe(
      'no-master-stock'
    );
  });

  // #3851: an unknown stock used to share `no-master-stock` with a known 0, and
  // the 0 the editor pre-filled for it then listed with no blocker at all.
  it('blocks stock-unknown under use-master when OpenLinker has no stock', () => {
    expect(computeResolvedStock({ mode: 'use-master' }, null, NO_OVERRIDE)).toEqual({
      value: null,
      source: 'master',
      blocker: 'stock-unknown',
    });
  });

  it('caps to min(master, N) under cap', () => {
    expect(computeResolvedStock({ mode: 'cap', value: 5 }, 12, NO_OVERRIDE)).toEqual({
      value: 5,
      source: 'policy',
      blocker: null,
    });
    expect(computeResolvedStock({ mode: 'cap', value: 5 }, 3, NO_OVERRIDE).value).toBe(3);
  });

  it('blocks cap when master is unknown or the capped value is 0', () => {
    expect(computeResolvedStock({ mode: 'cap', value: 5 }, null, NO_OVERRIDE).blocker).toBe(
      'stock-unknown'
    );
    expect(computeResolvedStock({ mode: 'cap', value: 5 }, 0, NO_OVERRIDE).blocker).toBe(
      'no-master-stock'
    );
  });

  it('uses the flat value verbatim and never blocks', () => {
    expect(computeResolvedStock({ mode: 'flat', value: 7 }, null, NO_OVERRIDE)).toEqual({
      value: 7,
      source: 'policy',
      blocker: null,
    });
  });

  it('lets a per-row stock override win over the policy', () => {
    expect(computeResolvedStock({ mode: 'use-master' }, null, { stock: 4 })).toEqual({
      value: 4,
      source: 'override',
      blocker: null,
    });
  });
});

describe('computeBlockers', () => {
  function base(overrides: Partial<ComputeBlockersInput> = {}): ComputeBlockersInput {
    return {
      hasVariant: true,
      categoryResult: { kind: 'matched', allegroCategoryId: 'cat-1', productCardId: 'card-1' },
      pricingPolicy: { mode: 'use-master' },
      stockPolicy: { mode: 'use-master' },
      masterPrice: 12,
      masterStock: 3,
      masterCurrency: 'PLN',
      batchCurrency: 'PLN',
      override: {},
      ...overrides,
    };
  }

  it('returns no blockers for a fully-resolved matched row', () => {
    expect(computeBlockers(base())).toEqual([]);
  });

  it('returns exactly [no-variant] when the product has no variant', () => {
    expect(computeBlockers(base({ hasVariant: false }))).toEqual(['no-variant']);
  });

  it('maps category outcomes to blockers', () => {
    expect(computeBlockers(base({ categoryResult: { kind: 'no-ean' } }))).toEqual(['no-ean']);
    expect(computeBlockers(base({ categoryResult: { kind: 'no-match' } }))).toEqual(['no-match']);
    expect(
      computeBlockers(base({ categoryResult: { kind: 'multi-match', candidates: [] } }))
    ).toEqual(['multi-match']);
  });

  it('suppresses the category blocker for a destination that resolves it at submit (#1096)', () => {
    // A `borrows` destination (Erli) resolves the category server-side at submit
    // (override → barcode → mapping), so a pre-flight non-match must not block.
    const cases: ComputeBlockersInput['categoryResult'][] = [
      { kind: 'no-match' },
      { kind: 'no-ean' },
      { kind: 'multi-match', candidates: [] },
    ];
    for (const categoryResult of cases) {
      expect(
        computeBlockers(base({ categoryResult, destinationResolvesCategoryAtSubmit: true }))
      ).toEqual([]);
    }
  });

  it('still blocks price/stock when category resolves at submit', () => {
    // The submit-time category resolution doesn't excuse genuine price/stock gaps.
    expect(
      computeBlockers(
        base({
          categoryResult: { kind: 'no-match' },
          destinationResolvesCategoryAtSubmit: true,
          masterPrice: null,
        })
      )
    ).toEqual(['no-master-price']);
  });

  it('co-occurs no-ean + no-master-price', () => {
    const result = computeBlockers(base({ categoryResult: { kind: 'no-ean' }, masterPrice: null }));
    expect(result).toEqual(['no-ean', 'no-master-price']);
  });

  it('fires currency-mismatch under markup when master currency differs', () => {
    const result = computeBlockers(
      base({ pricingPolicy: { mode: 'markup', percent: 10 }, masterCurrency: 'EUR' })
    );
    expect(result).toContain('currency-mismatch');
  });

  it('does NOT fire currency-mismatch under flat pricing', () => {
    const result = computeBlockers(
      base({ pricingPolicy: { mode: 'flat', amount: 50 }, masterCurrency: 'EUR' })
    );
    expect(result).not.toContain('currency-mismatch');
  });

  it('does NOT fire currency-mismatch when product currency is null', () => {
    const result = computeBlockers(base({ masterCurrency: null, masterPrice: 12 }));
    expect(result).not.toContain('currency-mismatch');
  });

  it('clears category + price + stock blockers once the operator overrides them', () => {
    const override: BulkPerProductOverride = {
      stock: 4,
      price: { amount: 50, currency: 'PLN' },
      overrides: { categoryId: 'cat-picked' },
    };
    const result = computeBlockers(
      base({
        categoryResult: { kind: 'multi-match', candidates: [] },
        masterPrice: null,
        masterStock: null,
        override,
      })
    );
    expect(result).toEqual([]);
  });

  // #810/#1096 - needs-product-parameters via Allegro's platform validator
  // (no card to inherit from + required product params).
  const withPickedCategory = (extra: Partial<ComputeBlockersInput> = {}) =>
    base({
      categoryResult: { kind: 'no-match' },
      override: { overrides: { categoryId: 'cat-1' } },
      willLinkProductCard: false,
      // These cases are about the product-parameter blocker, so the row carries
      // an image - otherwise the #2243 no-photo rule fires and every assertion
      // here is really testing two rules at once.
      imageCount: 1,
      platformValidate: allegroValidate,
      ...extra,
    });

  it('fires needs-product-parameters when no card links and a required product param is missing', () => {
    const result = computeBlockers(
      withPickedCategory({ requiredProductParamIds: ['brand', 'model'] })
    );
    expect(result).toContain(NEEDS_PARAMS);
  });

  it('does NOT fire when all required product params are supplied (clearable)', () => {
    const result = computeBlockers(
      withPickedCategory({
        requiredProductParamIds: ['brand', 'model'],
        override: {
          overrides: {
            categoryId: 'cat-1',
            parameters: [
              { id: 'brand', valuesIds: ['x'], section: 'product' },
              { id: 'model', values: ['Z9'], section: 'product' },
            ],
          },
        },
      })
    );
    expect(result).not.toContain(NEEDS_PARAMS);
  });

  it('does NOT fire when the row links a product card (params inherited, #808)', () => {
    const result = computeBlockers(
      withPickedCategory({
        willLinkProductCard: true,
        requiredProductParamIds: ['brand'],
      })
    );
    expect(result).not.toContain(NEEDS_PARAMS);
  });

  it('does NOT fire while the category schema is still unknown (undefined ids)', () => {
    const result = computeBlockers(withPickedCategory({ requiredProductParamIds: undefined }));
    expect(result).not.toContain(NEEDS_PARAMS);
  });

  it('does NOT fire for a category with no required product params (empty ids)', () => {
    const result = computeBlockers(withPickedCategory({ requiredProductParamIds: [] }));
    expect(result).not.toContain(NEEDS_PARAMS);
  });

  it('orders the param blocker before price/stock', () => {
    const result = computeBlockers(
      withPickedCategory({
        requiredProductParamIds: ['brand'],
        masterPrice: null,
        masterStock: null,
      })
    );
    expect(result).toEqual([NEEDS_PARAMS, 'no-master-price', 'stock-unknown']);
  });

  // #1962 - the host feeds the submit title through to the platform validator,
  // which owns the length rule. Without the thread the row read ready and only
  // failed per-record after submit.
  it('forwards the effective title so the platform length rule can fire', () => {
    const result = computeBlockers(
      withPickedCategory({ effectiveTitle: 'x'.repeat(120), requiredProductParamIds: [] })
    );
    expect(result).toContain(TITLE_TOO_LONG);
  });

  it('does NOT fire the length rule for a title within the limit', () => {
    const result = computeBlockers(
      withPickedCategory({ effectiveTitle: 'Short enough', requiredProductParamIds: [] })
    );
    expect(result).not.toContain(TITLE_TOO_LONG);
  });

  it('does NOT fire the length rule when no title is threaded (absent ⇒ empty)', () => {
    const result = computeBlockers(withPickedCategory({ requiredProductParamIds: [] }));
    expect(result).not.toContain(TITLE_TOO_LONG);
  });
});

// #4273 - a row with no EAN must carry exactly one "missing EAN" chip: the
// host's own `no-ean` when its category check ran, else Empik's own hard
// requirement when a category override (or a destination that resolves the
// category at submit) made the host skip that check entirely.
describe('computeBlockers - Empik missing-EAN duplicate suppression (#4273)', () => {
  const empikValidate = empikOfferValidation.validateRow;

  function base(overrides: Partial<ComputeBlockersInput> = {}): ComputeBlockersInput {
    return {
      hasVariant: true,
      categoryResult: { kind: 'no-ean' },
      pricingPolicy: { mode: 'use-master' },
      stockPolicy: { mode: 'use-master' },
      masterPrice: 12,
      masterStock: 3,
      masterCurrency: 'PLN',
      batchCurrency: 'PLN',
      override: {},
      platformValidate: empikValidate,
      ...overrides,
    };
  }

  it('does NOT duplicate the host no-ean chip when its category check ran', () => {
    const result = computeBlockers(base());
    expect(result).toContain('no-ean');
    expect(result).not.toContain(EMPIK_MISSING_EAN_BLOCKER);
  });

  it('raises its own chip when a category override skips the host check (the bug)', () => {
    const result = computeBlockers(base({ override: { overrides: { categoryId: 'cat-1' } } }));
    expect(result).not.toContain('no-ean');
    expect(result).toContain(EMPIK_MISSING_EAN_BLOCKER);
  });

  it('raises its own chip when a product-tier category clears the host check', () => {
    const result = computeBlockers(base({ productCategoryId: 'cat-1' }));
    expect(result).not.toContain('no-ean');
    expect(result).toContain(EMPIK_MISSING_EAN_BLOCKER);
  });

  it('raises its own chip when the destination resolves the category at submit', () => {
    const result = computeBlockers(base({ destinationResolvesCategoryAtSubmit: true }));
    expect(result).not.toContain('no-ean');
    expect(result).toContain(EMPIK_MISSING_EAN_BLOCKER);
  });

  it('raises neither chip once the row has a barcode', () => {
    const result = computeBlockers(
      base({
        categoryResult: { kind: 'matched', allegroCategoryId: 'cat-1', productCardId: '' },
        barcode: '9788380082113',
        catalogueConsulted: true,
        willLinkProductCard: true,
      })
    );
    expect(result).not.toContain('no-ean');
    expect(result).not.toContain(EMPIK_MISSING_EAN_BLOCKER);
  });
});

// ── Per-variant helpers (#1741) ──────────────────────────────────────────────
import {
  defaultImagesForVariant,
  distinguishingLabel,
  duplicateEanVariantIds,
  effectiveRowEan,
  effectiveVariantEan,
  hasExplicitNoBarcode,
  variantProductCardIdOf,
  imageCountForVariant,
  imageUrlsForVariant,
  isValidGtin,
  operatorPickedCategory,
  recomputeRowBlockers,
  recomputeVariantBlockers,
  siblingStockBlockers,
  submitCategoryIdOf,
  titleForRow,
  titleForVariant,
  toGtin14,
} from './bulk-policy';
import type { BulkVariantRow, BulkWizardConfig, BulkWizardRow } from './bulk-wizard.types';
import type { ProductVariant } from '../../../products';

function makeVariant(id: string, over: Partial<BulkVariantRow> = {}): BulkVariantRow {
  const variant: ProductVariant = {
    id,
    productId: 'prod_1',
    sku: id,
    attributes: { Rozmiar: 'M' },
    ean: '5901234123457',
    gtin: null,
    price: 39,
  } as unknown as ProductVariant;
  return {
    variantId: id,
    variant,
    ean: variant.ean,
    distinguishingAttributes: variant.attributes,
    masterStock: 10,
    masterPrice: 39,
    masterCurrency: 'PLN',
    included: true,
    blockers: [],
    resolvedCategoryId: 'cat-1',
    resolvedProductCardId: 'card-1',
    resolutionMethod: 'auto_detect',
    overriddenCard: null,
    mappingAgrees: false,
    categoryCandidates: [],
    override: {},
    ...over,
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

function makeWizardRow(variants: BulkVariantRow[]): BulkWizardRow {
  return {
    productId: 'prod_1',
    product: { id: 'prod_1', name: 'P', images: ['a.jpg'] } as unknown as BulkWizardRow['product'],
    primaryVariant: variants[0]?.variant ?? null,
    variants,
    blockers: [],
    resolvedCategoryId: null,
    resolvedProductCardId: null,
    resolutionMethod: null,
    masterPrice: null,
    masterStock: null,
    masterCurrency: null,
    categoryCandidates: [],
    override: {},
  };
}

describe('isValidGtin', () => {
  it('accepts a valid EAN-13 and rejects a bad check digit / non-numeric', () => {
    expect(isValidGtin('5901234123457')).toBe(true);
    expect(isValidGtin('5901234567890')).toBe(false);
    expect(isValidGtin('abc')).toBe(false);
  });
});

describe('effectiveVariantEan', () => {
  it('prefers the override EAN, then the master barcode', () => {
    expect(effectiveVariantEan(makeVariant('ol_variant_1'))).toBe('5901234123457');
    expect(
      effectiveVariantEan(
        makeVariant('ol_variant_1', { override: { overrides: { ean: '4006381333931' } } })
      )
    ).toBe('4006381333931');
  });
});

describe('effectiveRowEan (#4273)', () => {
  it('prefers the row override EAN, then the primary variant barcode', () => {
    expect(effectiveRowEan(makeWizardRow([makeVariant('ol_variant_1')]))).toBe('5901234123457');
    // `makeWizardRow` carries its OWN `override`, distinct from a variant's -
    // the row-level override is what `effectiveRowEan` reads first.
    expect(
      effectiveRowEan({
        ...makeWizardRow([makeVariant('ol_variant_1')]),
        override: { overrides: { ean: '4006381333931' } },
      })
    ).toBe('4006381333931');
  });

  it('returns null when the row has no primary variant or no barcode anywhere', () => {
    expect(effectiveRowEan(makeWizardRow([]))).toBeNull();
    const noBarcode = makeVariant('ol_variant_1', {
      variant: { ...makeVariant('ol_variant_1').variant, ean: null, gtin: null },
    });
    expect(effectiveRowEan(makeWizardRow([noBarcode]))).toBeNull();
  });
});

describe('a cleared barcode is an explicit "no barcode" (#4036)', () => {
  const cleared = (): BulkVariantRow =>
    makeVariant('ol_variant_1', { override: { overrides: { ean: '' } } });

  it('should read an empty ean override as no barcode, not as inherit', () => {
    expect(hasExplicitNoBarcode(cleared())).toBe(true);
    expect(hasExplicitNoBarcode(makeVariant('ol_variant_1'))).toBe(false);
    expect(effectiveVariantEan(cleared())).toBeNull();
  });

  it('should drop the catalogue card together with the barcode', () => {
    expect(variantProductCardIdOf(makeVariant('ol_variant_1'))).toBe('card-1');
    expect(variantProductCardIdOf(cleared())).toBeNull();
    expect(
      variantProductCardIdOf(
        makeVariant('ol_variant_1', { override: { overrides: { ean: '', productCardId: 'card-2' } } }),
      ),
    ).toBeNull();
  });

  it('should require product parameters once the card link is gone', () => {
    const row = makeWizardRow([cleared()]);
    const blockers = recomputeVariantBlockers(
      row,
      row.variants[0],
      CONFIG,
      new Map([['cat-1', ['p1']]]),
      allegroValidate,
    );
    expect(blockers).toContain(NEEDS_PARAMS);
  });
});

describe('a card-linked variant moved to another category (#4035)', () => {
  const blockersFor = (variant: BulkVariantRow): string[] => {
    const row = makeWizardRow([variant]);
    return recomputeVariantBlockers(row, variant, CONFIG, new Map(), allegroValidate);
  };

  it('should block the row when the chosen category differs from the card category', () => {
    const moved = makeVariant('ol_variant_1', { override: { overrides: { categoryId: 'cat-2' } } });
    expect(blockersFor(moved)).toContain('card-category-mismatch');
  });

  it('should stay ready when the chosen category is the card category', () => {
    const same = makeVariant('ol_variant_1', { override: { overrides: { categoryId: 'cat-1' } } });
    expect(blockersFor(same)).not.toContain('card-category-mismatch');
    expect(blockersFor(makeVariant('ol_variant_1'))).not.toContain('card-category-mismatch');
  });

  it('should not block once the barcode is cleared or the card was picked explicitly', () => {
    const cleared = makeVariant('ol_variant_1', {
      override: { overrides: { categoryId: 'cat-2', ean: '' } },
    });
    const picked = makeVariant('ol_variant_1', {
      override: { overrides: { categoryId: 'cat-2', productCardId: 'card-9' } },
    });
    expect(blockersFor(cleared)).not.toContain('card-category-mismatch');
    expect(blockersFor(picked)).not.toContain('card-category-mismatch');
  });
});

describe('a sibling card in another category than the resolved one (#4035 review)', () => {
  const card = { id: 'card-1', name: 'Card' } as unknown as BulkVariantRow['overriddenCard'];

  it('should block a resolved-only mismatch with no operator pick', () => {
    const variant = makeVariant('ol_variant_1');
    const row = { ...makeWizardRow([variant]), resolvedCategoryId: 'cat-family' };
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, new Map(), allegroValidate);
    expect(blockers).toContain('card-category-mismatch');
  });

  it('should never show the advisory chip next to the gating one', () => {
    const variant = makeVariant('ol_variant_1', { overriddenCard: card });
    const row = { ...makeWizardRow([variant]), resolvedCategoryId: 'cat-family' };
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, new Map(), allegroValidate);
    expect(blockers).toContain('card-category-mismatch');
    expect(blockers).not.toContain('card-category-differs');
  });
});

describe('distinguishingLabel', () => {
  it('uses attributes, falling back to Variant {n}', () => {
    expect(distinguishingLabel(makeVariant('ol_variant_1'), 0)).toBe('Rozmiar: M');
    expect(
      distinguishingLabel(makeVariant('ol_variant_1', { distinguishingAttributes: null }), 2)
    ).toBe('Variant 3');
  });
});

describe('imageCountForVariant', () => {
  it('counts the override image set when present, else the master', () => {
    const row = makeWizardRow([makeVariant('ol_variant_1')]);
    expect(imageCountForVariant(row, row.variants[0])).toBe(1);
    const withOverride = makeVariant('ol_variant_1', {
      override: { overrides: { imageUrls: [] } },
    });
    expect(imageCountForVariant(makeWizardRow([withOverride]), withOverride)).toBe(0);
  });

  it('counts the shared base image set when the variant has no override of its own', () => {
    const v = makeVariant('ol_variant_1');
    v.variant = { ...v.variant, defaultImages: ['http://localhost/a.jpg'] };
    const row = makeWizardRow([v]);
    row.override = { overrides: { imageUrls: ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg'] } };
    expect(imageCountForVariant(row, v)).toBe(2);
    expect(imageUrlsForVariant(row, v, false)).toEqual([
      'https://cdn.example.com/1.jpg',
      'https://cdn.example.com/2.jpg',
    ]);
  });

  it("counts the variant's resolved default images when it has no override", () => {
    const red = makeVariant('red', {});
    red.variant = { ...red.variant, defaultImages: ['314.jpg', 'a.jpg', 'b.jpg'] };
    expect(imageCountForVariant(makeWizardRow([red]), red)).toBe(3);
  });
});

describe('defaultImagesForVariant', () => {
  it('reads the API-resolved default list', () => {
    const red = makeVariant('red');
    red.variant = { ...red.variant, defaultImages: ['314.jpg', ' ', '312.jpg'] };
    expect(defaultImagesForVariant(red, ['312.jpg', '314.jpg'])).toEqual(['314.jpg', '312.jpg']);
  });

  it.each([
    ['is absent (older API)', undefined],
    ['is null', null],
    ['is empty', []],
  ])('falls back to the product images when the resolved list %s', (_label, defaultImages) => {
    const v = makeVariant('v');
    v.variant = { ...v.variant, defaultImages };
    expect(defaultImagesForVariant(v, ['312.jpg', '313.jpg'])).toEqual(['312.jpg', '313.jpg']);
  });
});

// #1962 - the title a submit would carry, so a platform length rule can measure
// it before the operator commits (previously only the adapter ever saw it).
describe('titleForRow / titleForVariant', () => {
  it('falls back to the master product name when nobody overrode the title', () => {
    const row = makeWizardRow([makeVariant('ol_variant_1')]);
    expect(titleForRow(row)).toBe('P');
    expect(titleForVariant(row, row.variants[0])).toBe('P');
  });

  it('prefers the base override, then the sibling own override', () => {
    const row = makeWizardRow([makeVariant('ol_variant_1')]);
    const withBase: BulkWizardRow = { ...row, override: { overrides: { title: 'Base title' } } };
    expect(titleForRow(withBase)).toBe('Base title');
    expect(titleForVariant(withBase, withBase.variants[0])).toBe('Base title');

    const ownTitle = makeVariant('ol_variant_1', {
      override: { overrides: { title: 'Own title' } },
    });
    expect(titleForVariant({ ...withBase, variants: [ownTitle] }, ownTitle)).toBe('Own title');
  });
});

describe('duplicateEanVariantIds', () => {
  it('flags two included variants sharing a valid EAN', () => {
    const rows = [
      makeWizardRow([
        makeVariant('ol_variant_1', { ean: '5901234123457' }),
        makeVariant('ol_variant_2', { ean: '5901234123457' }),
      ]),
    ];
    const dupes = duplicateEanVariantIds(rows);
    expect(dupes.has('ol_variant_1')).toBe(true);
    expect(dupes.has('ol_variant_2')).toBe(true);
  });

  it('ignores excluded variants', () => {
    const rows = [
      makeWizardRow([
        makeVariant('ol_variant_1', { ean: '5901234123457' }),
        makeVariant('ol_variant_2', { ean: '5901234123457', included: false }),
      ]),
    ];
    expect(duplicateEanVariantIds(rows).size).toBe(0);
  });
});

describe('recomputeVariantBlockers', () => {
  it('downgrades no-master-stock for a multi-variant sibling', () => {
    const variant = makeVariant('ol_variant_1', { masterStock: 0 });
    const row = makeWizardRow([variant, makeVariant('ol_variant_2')]);
    const blockers = recomputeVariantBlockers(
      row,
      variant,
      CONFIG,
      new Map(),
      undefined,
      false,
      true
    );
    expect(blockers).not.toContain('no-master-stock');
  });

  it('blocks a multi-variant sibling whose stock OpenLinker does not have (#3851)', () => {
    const variant = makeVariant('ol_variant_1', { masterStock: null });
    const row = makeWizardRow([variant, makeVariant('ol_variant_2')]);
    // Flat policy on purpose: no policy reaches a sibling's offer, which always
    // lists at its master stock, so an unknown one blocks regardless.
    const blockers = recomputeVariantBlockers(
      row,
      variant,
      { ...CONFIG, stockPolicy: { mode: 'flat', value: 5 } },
      new Map(),
      undefined,
      false,
      true
    );
    expect(blockers).toContain('stock-unknown');
    expect(blockers).not.toContain('no-master-stock');
  });

  it('should not report a catalogue lookup for an EAN typed after Resolve', () => {
    const seen: OfferRowValidationInput[] = [];
    const capture = (input: OfferRowValidationInput): string[] => {
      seen.push(input);
      return [];
    };
    const typed = makeVariant('ol_variant_1', {
      override: { overrides: { ean: '9788377585061' } },
    });
    const master = makeVariant('ol_variant_2');

    for (const variant of [typed, master]) {
      recomputeVariantBlockers(
        makeWizardRow([variant]),
        variant,
        CONFIG,
        new Map(),
        capture,
        false,
        false,
        { catalogueConsulted: true }
      );
    }

    // The lookup answered for the master barcode, not the one typed since.
    expect(seen.map((input) => input.catalogueConsulted)).toEqual([false, true]);
  });

  it('flags an invalid supplied barcode as invalid-barcode, not no-ean (#2240)', () => {
    const variant = makeVariant('ol_variant_1', {
      override: { overrides: { ean: '5901234567890' } },
    });
    const row = makeWizardRow([variant]);
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, new Map());
    // "add a barcode" and "correct the barcode you typed" are different fixes,
    // so they are different blockers with different sentences.
    expect(blockers).toContain('invalid-barcode');
    expect(blockers).not.toContain('no-ean');
  });

  it('resolves blockers using the per-product policy over the batch default (#1741)', () => {
    // Master price is absent - the batch `use-master` policy would flag
    // no-master-price, but the product's shared-base override sets a flat price.
    const variant = makeVariant('ol_variant_1', { masterPrice: null });
    const row: BulkWizardRow = {
      ...makeWizardRow([variant, makeVariant('ol_variant_2')]),
      override: { pricingPolicy: { mode: 'flat', amount: 50 } },
    };
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, new Map());
    expect(blockers).not.toContain('no-master-price');
  });

  it('clears no-ean when a valid rescue barcode is supplied for a barcode-less variant (#1741)', () => {
    const barcodeless = makeVariant('ol_variant_1', {
      variant: {
        id: 'ol_variant_1',
        productId: 'prod_1',
        sku: 's',
        attributes: null,
        ean: null,
        gtin: null,
        price: 39,
      } as unknown as ProductVariant,
      ean: null,
      resolvedCategoryId: null,
      resolvedProductCardId: null,
      blockers: ['no-ean'],
    });
    const row = makeWizardRow([barcodeless]);

    // No rescue barcode yet -> the no-ean blocker persists.
    expect(recomputeVariantBlockers(row, barcodeless, CONFIG, new Map())).toContain('no-ean');

    // Operator supplies a valid GTIN -> no-ean clears and the row is ready.
    const rescued: BulkVariantRow = {
      ...barcodeless,
      override: { overrides: { ean: '5901234123457' } },
    };
    const blockers = recomputeVariantBlockers(row, rescued, CONFIG, new Map());
    expect(blockers).not.toContain('no-ean');
    expect(blockers).toHaveLength(0);
  });

  it('validates a variant with its own category (#1924) against THAT category required params, not the family resolved one', () => {
    // Family/resolved category ('cat-1') requires 'brand'; the variant's own
    // override category ('cat-tester') requires 'material' instead. A variant
    // given its own category via the per-variant bar (#1924) must be checked
    // against its own schema, not the family's.
    const requiredByCategory = new Map<string, readonly string[]>([
      ['cat-1', ['brand']],
      ['cat-tester', ['material']],
    ]);
    const withOwnCategory = makeVariant('ol_variant_1', {
      resolvedCategoryId: 'cat-1',
      resolvedProductCardId: null,
      override: { overrides: { categoryId: 'cat-tester' } },
    });
    const row = makeWizardRow([withOwnCategory]);

    const blockers = recomputeVariantBlockers(
      row,
      withOwnCategory,
      CONFIG,
      requiredByCategory,
      allegroValidate
    );

    expect(blockers).toContain(NEEDS_PARAMS);
  });

  it('does not block on the family category requirement once satisfied by the variant own category override', () => {
    // 'cat-1' requires 'brand' (unsatisfied), but this variant overrides to
    // 'cat-tester', which has no required params at all - it must not inherit
    // the family category's blocker.
    const requiredByCategory = new Map<string, readonly string[]>([
      ['cat-1', ['brand']],
      ['cat-tester', []],
    ]);
    const withOwnCategory = makeVariant('ol_variant_1', {
      resolvedCategoryId: 'cat-1',
      resolvedProductCardId: null,
      override: { overrides: { categoryId: 'cat-tester' } },
    });
    const row = makeWizardRow([withOwnCategory]);

    const blockers = recomputeVariantBlockers(
      row,
      withOwnCategory,
      CONFIG,
      requiredByCategory,
      allegroValidate
    );

    expect(blockers).not.toContain(NEEDS_PARAMS);
  });
});

describe('recomputeRowBlockers forwards barcode + catalogueConsulted (#4273)', () => {
  const empikValidate = empikOfferValidation.validateRow;

  function makeRowWithEan(ean: string | null): BulkWizardRow {
    const variant = makeVariant('ol_variant_1', {
      variant: { ...makeVariant('ol_variant_1').variant, ean, gtin: null },
    });
    return makeWizardRow([variant]);
  }

  it('returns no-variant when the row has no primary variant', () => {
    expect(recomputeRowBlockers(makeWizardRow([]), CONFIG, new Map(), empikValidate)).toEqual([
      'no-variant',
    ]);
  });

  it("forwards the row's effective barcode, so a platform EAN check sees it", () => {
    expect(
      recomputeRowBlockers(makeRowWithEan('5901234123457'), CONFIG, new Map(), empikValidate)
    ).not.toContain(EMPIK_MISSING_EAN_BLOCKER);
    expect(
      recomputeRowBlockers(makeRowWithEan(null), CONFIG, new Map(), empikValidate)
    ).toContain(EMPIK_MISSING_EAN_BLOCKER);
  });

  it('forwards catalogueConsulted, so a card-related chip only fires once a lookup ran', () => {
    const row = makeRowWithEan('5901234123457');

    const withLookup = recomputeRowBlockers(
      row,
      CONFIG,
      new Map(),
      empikValidate,
      false,
      true // catalogueConsulted
    );
    expect(withLookup).toContain(EMPIK_NEW_CARD_NOTICE);

    const withoutLookup = recomputeRowBlockers(
      row,
      CONFIG,
      new Map(),
      empikValidate,
      false,
      false
    );
    expect(withoutLookup).not.toContain(EMPIK_NEW_CARD_NOTICE);
  });
});

describe('a bundle the destination cannot plan as a set (Empik multipack)', () => {
  const empikValidate = empikOfferValidation.validateRow;
  const multipack = makeVariant('ol_variant_1', {
    overriddenCard: null,
    resolvedProductCardId: null,
  });
  const row: BulkWizardRow = {
    ...makeWizardRow([multipack]),
    product: { id: 'prod_1', name: 'P', images: [] } as unknown as BulkWizardRow['product'],
  };
  const blockersWith = (context: Parameters<typeof recomputeVariantBlockers>[7]): string[] =>
    recomputeVariantBlockers(row, multipack, CONFIG, new Map(), empikValidate, false, false, {
      catalogueConsulted: true,
      ...context,
    });

  it('should count the photos of its components, which the offer builder lists it with', () => {
    expect(
      blockersWith({ bundleComponentImageCountByVariant: new Map([['ol_variant_1', 1]]) }),
    ).not.toContain(EMPIK_CARD_NO_IMAGE_BLOCKER);
  });

  it('should still block when no component has a photo, or the row is not a bundle', () => {
    expect(
      blockersWith({ bundleComponentImageCountByVariant: new Map([['ol_variant_1', 0]]) }),
    ).toContain(EMPIK_CARD_NO_IMAGE_BLOCKER);
    expect(blockersWith({})).toContain(EMPIK_CARD_NO_IMAGE_BLOCKER);
  });

  it('should keep an emptied images override as a missing photo', () => {
    const emptied = { ...multipack, override: { overrides: { imageUrls: [] } } };
    const blockers = recomputeVariantBlockers(
      { ...row, variants: [emptied] },
      emptied,
      CONFIG,
      new Map(),
      empikValidate,
      false,
      false,
      { catalogueConsulted: true, bundleComponentImageCountByVariant: new Map([['ol_variant_1', 2]]) },
    );
    expect(blockers).toContain(EMPIK_CARD_NO_IMAGE_BLOCKER);
  });

  describe('pack quantity (#4631)', () => {
    const inCategory = { ...multipack, resolvedCategoryId: 'cat-1' };
    const blockersFor = (packed: boolean, required: boolean): string[] =>
      recomputeVariantBlockers(
        { ...row, resolvedCategoryId: 'cat-1', variants: [inCategory] },
        inCategory,
        CONFIG,
        new Map([['cat-1', required ? ['2039'] : []]]),
        empikValidate,
        false,
        false,
        {
          catalogueConsulted: true,
          schemaByCategory: new Map([
            [
              'cat-1',
              [
                {
                  id: '2039',
                  name: 'Liczba sztuk w opakowaniu',
                  type: 'integer' as const,
                  required,
                  restrictions: {},
                },
              ],
            ],
          ]),
          ...(packed
            ? {
                packQuantityByVariant: new Map([
                  ['ol_variant_1', { id: '2039', values: ['6'], section: 'product' as const }],
                ]),
              }
            : {}),
        },
      );

    it('should warn about an empty value on a set or a plain product', () => {
      expect(blockersFor(false, false)).toContain(EMPIK_CARD_PACK_QUANTITY_NOTICE);
    });

    it('should not ask for it on a multipack, even when the category requires it', () => {
      expect(blockersFor(true, false)).not.toContain(EMPIK_CARD_PACK_QUANTITY_NOTICE);
      expect(blockersFor(true, true)).not.toContain(EMPIK_CARD_MISSING_PARAMETERS_BLOCKER);
      expect(blockersFor(false, true)).toContain(EMPIK_CARD_MISSING_PARAMETERS_BLOCKER);
    });
  });
});

// ── #1934 preflight-vs-backend divergences ───────────────────────────────────

describe('#1934/F3 - a non-positive price must block the row, not the batch', () => {
  // `CreateOfferPriceDto.amount` is `@IsPositive()` and is validated per
  // override-map value, so one `0` rejects the WHOLE request with an opaque
  // `price: invalid value`. `markup` and `use-master` already guarded this;
  // `flat` and the per-row override did not.
  it('blocks a flat policy amount of 0', () => {
    const result = computeResolvedPrice({ mode: 'flat', amount: 0 }, 39, {});
    expect(result.value).toBeNull();
    expect(result.blocker).toBe('no-master-price');
  });

  it('blocks a per-row price override of 0', () => {
    const result = computeResolvedPrice({ mode: 'use-master' }, 39, {
      price: { amount: 0, currency: 'PLN' },
    });
    expect(result.value).toBeNull();
    expect(result.blocker).toBe('no-master-price');
  });

  it('still accepts a positive flat amount', () => {
    const result = computeResolvedPrice({ mode: 'flat', amount: 12.5 }, null, {});
    expect(result).toMatchObject({ value: 12.5, blocker: null });
  });
});

describe('#1934/F7 - duplicate EAN detection must normalise to GTIN-14', () => {
  // The backend pads to GTIN-14 before comparing, so `5901234123457` and
  // `05901234123457` are one identity there. Keying on the raw string left the
  // wizard silent while the backend 400d the whole batch.
  it('treats a zero-padded GTIN-14 and its EAN-13 as the same identity', () => {
    const rows = [
      makeWizardRow([
        makeVariant('ol_variant_a', { override: { overrides: { ean: '5901234123457' } } }),
      ]),
      makeWizardRow([
        makeVariant('ol_variant_b', { override: { overrides: { ean: '05901234123457' } } }),
      ]),
    ];

    expect(duplicateEanVariantIds(rows)).toEqual(new Set(['ol_variant_a', 'ol_variant_b']));
  });

  it('does not flag genuinely different barcodes', () => {
    const rows = [
      makeWizardRow([
        makeVariant('ol_variant_a', { override: { overrides: { ean: '5901234123457' } } }),
      ]),
      makeWizardRow([
        makeVariant('ol_variant_b', { override: { overrides: { ean: '4006381333931' } } }),
      ]),
    ];

    expect(duplicateEanVariantIds(rows).size).toBe(0);
  });

  it('normalises to the padded form', () => {
    expect(toGtin14('5901234123457')).toBe('05901234123457');
    expect(toGtin14('05901234123457')).toBe('05901234123457');
  });
});

// ── #2240 - the product-tier category, and failing closed on an unknown outcome ──

describe('productCategoryIdOf', () => {
  it('prefers the shared-base override over the resolved product category', () => {
    const row = makeWizardRow([makeVariant('ol_variant_1')]);
    expect(productCategoryIdOf(row)).toBeNull();

    row.resolvedCategoryId = 'cat-resolved';
    expect(productCategoryIdOf(row)).toBe('cat-resolved');

    row.override = { overrides: { categoryId: 'cat-picked' } };
    expect(productCategoryIdOf(row)).toBe('cat-picked');
  });
});

describe('recomputeVariantBlockers - product-tier category (#2240)', () => {
  const EMPTY_SCHEMA = new Map<string, readonly string[]>();

  it('clears a sibling category blocker once the shared category is set', () => {
    const blocked = makeVariant('ol_variant_1', {
      resolvedCategoryId: null,
      resolvedProductCardId: null,
      blockers: ['no-match'],
    });
    const row = makeWizardRow([blocked, makeVariant('ol_variant_2')]);

    // The submit would pin the product category either way; before #2240
    // readiness read the variant tier only, which is the defect.
    expect(
      recomputeVariantBlockers(row, blocked, CONFIG, EMPTY_SCHEMA, undefined, false, true)
    ).toContain('no-match');

    row.override = { overrides: { categoryId: 'cat-picked' } };
    expect(
      recomputeVariantBlockers(row, blocked, CONFIG, EMPTY_SCHEMA, undefined, false, true)
    ).not.toContain('no-match');
  });

  it("keeps a sibling's own override winning over the shared category", () => {
    const own = makeVariant('ol_variant_1', {
      resolvedCategoryId: null,
      resolvedProductCardId: null,
      blockers: ['no-match'],
      override: { overrides: { categoryId: 'cat-own' } },
    });
    const row = makeWizardRow([own]);
    row.override = { overrides: { categoryId: 'cat-shared' } };

    expect(
      recomputeVariantBlockers(row, own, CONFIG, EMPTY_SCHEMA, undefined, false, true)
    ).not.toContain('no-match');
  });

  it('reports an invalid barcode as its own cause, replacing the category cause', () => {
    const bad = makeVariant('ol_variant_1', {
      resolvedCategoryId: null,
      resolvedProductCardId: null,
      blockers: ['no-match'],
      override: { overrides: { ean: '5901234123456' } },
    });
    const row = makeWizardRow([bad]);

    const blockers = recomputeVariantBlockers(
      row,
      bad,
      CONFIG,
      EMPTY_SCHEMA,
      undefined,
      false,
      true
    );
    expect(blockers).toContain('invalid-barcode');
    expect(blockers).not.toContain('no-match');
    expect(blockers).not.toContain('no-ean');
  });
});

describe('computeBlockers - unknown resolve outcome (#2240)', () => {
  const base: ComputeBlockersInput = {
    hasVariant: true,
    categoryResult: { kind: 'matched', allegroCategoryId: 'cat-1', productCardId: '' },
    pricingPolicy: { mode: 'use-master' },
    stockPolicy: { mode: 'use-master' },
    masterPrice: 39,
    masterStock: 5,
    masterCurrency: 'PLN',
    batchCurrency: 'PLN',
    override: NO_OVERRIDE,
  };

  it('blocks rather than falling through when the discriminant is unrecognised', () => {
    // The shape of a discriminant added backend-first.
    const unknown = { kind: 'lookup-failed' } as unknown as ComputeBlockersInput['categoryResult'];

    expect(computeBlockers({ ...base, categoryResult: unknown })).toEqual([
      'unknown-category-result',
    ]);
  });

  it('still clears the category when a product-tier category is pinned', () => {
    const unknown = { kind: 'lookup-failed' } as unknown as ComputeBlockersInput['categoryResult'];

    expect(
      computeBlockers({ ...base, categoryResult: unknown, productCategoryId: 'cat-picked' })
    ).toEqual([]);
  });

  it('keeps saying "not understood" across a reblock, rather than degrading to no-match', () => {
    // The reblock reconstructs the outcome from the row's own blockers. Falling
    // through to `no-match` there would make the row claim the catalogue has no
    // match for this barcode - which is exactly what the lookup did not say.
    const variant = makeVariant('ol_variant_1', {
      resolvedCategoryId: null,
      resolvedProductCardId: null,
      blockers: ['unknown-category-result'],
    });
    const row = makeWizardRow([variant]);

    expect(recomputeVariantBlockers(row, variant, CONFIG, new Map())).toEqual([
      'unknown-category-result',
    ]);
  });
});

describe('computeBlockers - destination did not answer (#4462)', () => {
  const base: ComputeBlockersInput = {
    hasVariant: true,
    categoryResult: { kind: 'unavailable' },
    pricingPolicy: { mode: 'use-master' },
    stockPolicy: { mode: 'use-master' },
    masterPrice: 39,
    masterStock: 5,
    masterCurrency: 'PLN',
    batchCurrency: 'PLN',
    override: NO_OVERRIDE,
  };

  it('blocks with its own id, never the no-match one', () => {
    // `no-match` says "not in the catalogue", which is false when nothing answered.
    expect(computeBlockers(base)).toEqual(['catalogue-unavailable']);
  });

  it('clears once a category is pinned at the product tier', () => {
    expect(computeBlockers({ ...base, productCategoryId: 'cat-picked' })).toEqual([]);
  });

  it('keeps saying "did not answer" across a reblock', () => {
    const variant = makeVariant('ol_variant_1', {
      resolvedCategoryId: null,
      resolvedProductCardId: null,
      blockers: ['catalogue-unavailable'],
    });
    const row = makeWizardRow([variant]);

    expect(recomputeVariantBlockers(row, variant, CONFIG, new Map())).toEqual([
      'catalogue-unavailable',
    ]);
  });
});

describe('siblingStockBlockers (#3851)', () => {
  it('should drop a known zero, which lists the sibling out of stock', () => {
    expect(siblingStockBlockers(['no-master-stock', 'no-ean'], 0)).toEqual(['no-ean']);
  });

  it('should block a sibling whose stock is unknown', () => {
    expect(siblingStockBlockers(['no-ean'], null)).toEqual(['no-ean', 'stock-unknown']);
  });

  it('should not duplicate an existing stock-unknown blocker', () => {
    expect(siblingStockBlockers(['stock-unknown'], null)).toEqual(['stock-unknown']);
  });

  it('should leave a sibling with a known stock alone', () => {
    expect(siblingStockBlockers([], 4)).toEqual([]);
  });
});

// ── Attribute rule preview (#3995) ───────────────────────────────────────────
import { projectedFor, projectionStateFor } from './bulk-policy';

describe('attribute rule preview and the required-parameter check (#3995)', () => {
  const cardless = (id: string, over: Partial<BulkVariantRow> = {}): BulkVariantRow =>
    makeVariant(id, { resolvedProductCardId: null, ...over });
  const required = new Map<string, readonly string[]>([['cat-1', ['rozmiar', 'kolor']]]);

  it('should clear needs-product-parameters when the rules fill every required product parameter', () => {
    const variant = cardless('v1');
    const row = makeWizardRow([variant]);
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, required, allegroValidate, false, false, {
      projectedByVariant: new Map([
        [
          'v1',
          {
            categoryId: 'cat-1',
            parameters: [
              { id: 'rozmiar', valuesIds: ['m'], section: 'product' },
              { id: 'kolor', valuesIds: ['black'], section: 'product' },
            ],
          },
        ],
      ]),
    });
    expect(blockers).not.toContain(NEEDS_PARAMS);
  });

  it('should keep the flag when a rule covers only some required parameters', () => {
    const variant = cardless('v1');
    const row = makeWizardRow([variant]);
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, required, allegroValidate, false, false, {
      projectedByVariant: new Map([
        ['v1', { categoryId: 'cat-1', parameters: [{ id: 'rozmiar', valuesIds: ['m'], section: 'product' }] }],
      ]),
    });
    expect(blockers).toContain(NEEDS_PARAMS);
  });

  it('should count a rule value and an operator value together', () => {
    const variant = cardless('v1', {
      override: { overrides: { parameters: [{ id: 'kolor', valuesIds: ['white'], section: 'product' }] } },
    });
    const row = makeWizardRow([variant]);
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, required, allegroValidate, false, false, {
      projectedByVariant: new Map([
        ['v1', { categoryId: 'cat-1', parameters: [{ id: 'rozmiar', valuesIds: ['m'], section: 'product' }] }],
      ]),
    });
    expect(blockers).not.toContain(NEEDS_PARAMS);
  });

  it('should not credit a preview computed for a different category', () => {
    const variant = cardless('v1', { override: { overrides: { categoryId: 'cat-1' } } });
    const row = makeWizardRow([variant]);
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, required, allegroValidate, false, false, {
      projectedByVariant: new Map([
        [
          'v1',
          {
            categoryId: 'cat-old',
            parameters: [
              { id: 'rozmiar', valuesIds: ['m'], section: 'product' },
              { id: 'kolor', valuesIds: ['black'], section: 'product' },
            ],
          },
        ],
      ]),
    });
    expect(blockers).toContain(NEEDS_PARAMS);
  });

  it('should not let an offer-section rule value satisfy a product-section requirement', () => {
    const variant = cardless('v1');
    const row = makeWizardRow([variant]);
    const blockers = recomputeVariantBlockers(row, variant, CONFIG, required, allegroValidate, false, false, {
      projectedByVariant: new Map([
        [
          'v1',
          {
            categoryId: 'cat-1',
            parameters: [
              { id: 'rozmiar', valuesIds: ['m'], section: 'offer' },
              { id: 'kolor', valuesIds: ['black'], section: 'offer' },
            ],
          },
        ],
      ]),
    });
    expect(blockers).toContain(NEEDS_PARAMS);
  });

  describe('a preview that has not answered (#4629)', () => {
    const filled = new Map([
      [
        'v1',
        {
          categoryId: 'cat-1',
          parameters: [
            { id: 'rozmiar', valuesIds: ['m'], section: 'product' as const },
            { id: 'kolor', valuesIds: ['black'], section: 'product' as const },
          ],
        },
      ],
    ]);
    const blockersFor = (context: Parameters<typeof recomputeVariantBlockers>[7]): string[] => {
      const variant = cardless('v1');
      return recomputeVariantBlockers(
        makeWizardRow([variant]),
        variant,
        CONFIG,
        required,
        allegroValidate,
        false,
        false,
        context,
      );
    };

    it('should not show needs-product-parameters while the preview is pending', () => {
      const blockers = blockersFor({ projectionPendingVariantIds: new Set(['v1']) });
      expect(blockers).not.toContain(NEEDS_PARAMS);
      expect(blockers).not.toContain('params-not-checked');
    });

    it('should show params-not-checked instead of needs-product-parameters when the preview failed', () => {
      const blockers = blockersFor({ projectionFailedVariantIds: new Set(['v1']) });
      expect(blockers).not.toContain(NEEDS_PARAMS);
      expect(blockers).toContain('params-not-checked');
    });

    it('should clear the flag once the answer fills every required parameter', () => {
      expect(blockersFor({ projectedByVariant: filled })).not.toContain(NEEDS_PARAMS);
    });

    it('should show the flag once the answer leaves a required parameter empty', () => {
      expect(
        blockersFor({ projectedByVariant: new Map([['v1', { categoryId: 'cat-1', parameters: [] }]]) }),
      ).toContain(NEEDS_PARAMS);
    });

    it('projectionStateFor should report pending before failed, and nothing without a category', () => {
      const context = {
        projectionPendingVariantIds: new Set(['v1']),
        projectionFailedVariantIds: new Set(['v1', 'v2']),
      };
      expect(projectionStateFor(context, 'v1', 'cat-1')).toBe('pending');
      expect(projectionStateFor(context, 'v2', 'cat-1')).toBe('failed');
      expect(projectionStateFor(context, 'v3', 'cat-1')).toBeUndefined();
      expect(projectionStateFor(context, 'v1', null)).toBeUndefined();
    });
  });

  it('projectedFor should answer only for the category the variant submits under', () => {
    const context = {
      projectedByVariant: new Map([['v1', { categoryId: 'cat-1', parameters: [] }]]),
    };
    expect(projectedFor(context, 'v1', 'cat-1')).toEqual([]);
    expect(projectedFor(context, 'v1', 'cat-2')).toBeUndefined();
    expect(projectedFor(context, 'v1', null)).toBeUndefined();
    expect(projectedFor(context, 'v2', 'cat-1')).toBeUndefined();
  });

  it('submitCategoryIdOf should prefer the variant override, then the product tier, then its own match', () => {
    const own = cardless('v1', { resolvedCategoryId: 'cat-match' });
    expect(submitCategoryIdOf(makeWizardRow([own]), own)).toBe('cat-match');
    const pinned = cardless('v1', { override: { overrides: { categoryId: 'cat-variant' } } });
    expect(submitCategoryIdOf(makeWizardRow([pinned]), pinned)).toBe('cat-variant');
  });
});

describe('catalogue card vs category mapping (#3994)', () => {
  const card = { allegroCategoryId: 'cat-powerbanki', productCardId: 'card-power' };
  const mappedVariant = (over: Partial<BulkVariantRow> = {}): BulkVariantRow =>
    makeVariant('ol_variant_1', {
      resolvedCategoryId: 'cat-tshirty',
      resolvedProductCardId: null,
      resolutionMethod: 'category_mapping',
      overriddenCard: card,
      ...over,
    });

  it('should emit the advisory card chip when a card was set aside for the mapping', () => {
    const variant = mappedVariant();
    const row = makeWizardRow([variant]);

    const blockers = recomputeVariantBlockers(row, variant, CONFIG, new Map());

    expect(blockers).toContain('card-category-differs');
  });

  it('should keep the chip on a multi-variant sibling, whose category is always the product pin', () => {
    // The product tier carries the resolved category for every sibling, which
    // is what `hasCategoryOverride` reads - the chip must not hide behind it.
    const variant = mappedVariant();
    const row: BulkWizardRow = {
      ...makeWizardRow([variant, makeVariant('ol_variant_2')]),
      resolvedCategoryId: 'cat-tshirty',
    };

    const blockers = recomputeVariantBlockers(row, variant, CONFIG, new Map());

    expect(blockers).toContain('card-category-differs');
  });

  it('should drop the chip once the operator picks a category at the product tier', () => {
    const variant = mappedVariant();
    const row: BulkWizardRow = {
      ...makeWizardRow([variant]),
      override: { overrides: { categoryId: 'cat-powerbanki', productCardId: 'card-power' } },
    };

    const blockers = recomputeVariantBlockers(row, variant, CONFIG, new Map());

    expect(blockers).not.toContain('card-category-differs');
  });

  it('should never emit the chip when no card was set aside', () => {
    const variant = makeVariant('ol_variant_1');
    const row = makeWizardRow([variant]);

    expect(recomputeVariantBlockers(row, variant, CONFIG, new Map())).not.toContain(
      'card-category-differs',
    );
  });

  it('should treat a resolved category as not picked by the operator', () => {
    const variant = makeVariant('ol_variant_1');
    const row: BulkWizardRow = { ...makeWizardRow([variant]), resolvedCategoryId: 'cat-1' };

    expect(operatorPickedCategory(row, variant)).toBe(false);
    expect(
      operatorPickedCategory(row, { ...variant, override: { overrides: { categoryId: 'cat-2' } } }),
    ).toBe(true);
  });

  it('should resolve the submitted category variant override first, then product tier, then own match', () => {
    const variant = makeVariant('ol_variant_1', { resolvedCategoryId: 'cat-own' });
    const row = makeWizardRow([variant]);

    expect(submitCategoryIdOf(row, variant)).toBe('cat-own');
    expect(submitCategoryIdOf({ ...row, resolvedCategoryId: 'cat-product' }, variant)).toBe(
      'cat-product',
    );
    expect(
      submitCategoryIdOf(
        { ...row, resolvedCategoryId: 'cat-product' },
        { ...variant, override: { overrides: { categoryId: 'cat-variant' } } },
      ),
    ).toBe('cat-variant');
  });
});

describe('computeBlockers for a bundle (#3520)', () => {
  const bundle = (suggested: string | null, chosen: string | null, codes: string[] = []) => ({
    components: [
      {
        variantId: 'c1',
        productId: 'p1',
        name: 'Kubek',
        problems: codes.map((code) => ({ code, message: code })),
      },
    ],
    suggestedCategoryId: suggested,
    chosenCategoryId: chosen,
  });
  const input = (over: Partial<ComputeBlockersInput> = {}): ComputeBlockersInput => ({
    hasVariant: true,
    categoryResult: { kind: 'no-ean' },
    pricingPolicy: { mode: 'use-master' },
    stockPolicy: { mode: 'use-master' },
    masterPrice: 12,
    masterStock: 3,
    masterCurrency: 'PLN',
    batchCurrency: 'PLN',
    override: {},
    platformValidate: allegroValidate,
    imageCount: 1,
    effectiveTitle: 'Zestaw poranny kawa i kubek',
    barcode: '5901234123457',
    catalogueConsulted: true,
    ...over,
  });

  it('should drop the own-barcode category and catalogue chips when a category is suggested', () => {
    const blockers = computeBlockers(input({ bundle: bundle('74035', '74035') }));
    expect(blockers).toEqual([]);
  });

  it('should still ask for a category when nothing is suggested or chosen', () => {
    expect(computeBlockers(input({ bundle: bundle(null, null) }))).toEqual(['no-match']);
  });

  it('should say the catalogue card names no category rather than "not in the catalogue"', () => {
    // The composition panel reports the component as a catalogue card, so the
    // row must not claim the catalogue has no match.
    const blockers = computeBlockers(
      input({ bundle: bundle(null, null), bundleCardWithoutCategory: true }),
    );
    expect(blockers).toEqual(['bundle-card-no-category']);
    expect(blockers).not.toContain('no-match');
  });

  it('should name a category that differs from the first component card', () => {
    expect(computeBlockers(input({ bundle: bundle('74035', '110886'), productCategoryId: '110886' }))).toEqual([
      'allegro:bundle-category-mismatch',
    ]);
  });

  it('should carry the component problems through as blockers', () => {
    expect(
      computeBlockers(
        input({ bundle: bundle('74035', '74035', ['PRODUCT_SET_COMPONENT_UNPUBLISHABLE']) }),
      ),
    ).toEqual(['allegro:bundle-component-missing']);
  });

  it('should list at the sets sellable and fall back to the row stock when unknown', () => {
    const variant = { masterStock: 50 } as unknown as Parameters<typeof bundleStock>[1];
    const preview = (availableSets: number | null) =>
      ({ availableSets }) as unknown as Parameters<typeof bundleStock>[0];
    expect(bundleStock(preview(3), variant)).toBe(3);
    expect(bundleStock(preview(null), variant)).toBe(50);
  });
});

import { variantMissingParameterNames } from './bulk-policy';
import { erliOfferValidation } from '../erli/erli-offer-validation';
import type { CategoryParameterLike } from '../../../../shared/plugins';

describe('variantMissingParameterNames (#4456)', () => {
  const schema: CategoryParameterLike[] = [
    { id: '11323', name: 'Stan', type: 'dictionary', required: true, restrictions: {} },
    { id: '1', name: 'Marka', type: 'string', required: true, restrictions: {} },
    { id: '2', name: 'Kod producenta', type: 'string', required: true, restrictions: {} },
  ];
  const namesFor = erliOfferValidation.missingParameterNames;

  it('names what the platform blocker counts, from the variant submit category', () => {
    const variant = makeVariant('v1', {
      override: { overrides: { parameters: [{ id: '1', values: ['Silver Monkey'], section: 'product' }] } },
    });
    const names = variantMissingParameterNames(
      makeWizardRow([variant]),
      variant,
      { schemaByCategory: new Map([['cat-1', schema]]) },
      namesFor,
    );
    expect(names).toEqual(['Kod producenta']);
  });

  it('names nothing when the platform declares no names or the schema is not loaded', () => {
    const variant = makeVariant('v1');
    const row = makeWizardRow([variant]);
    expect(variantMissingParameterNames(row, variant, {}, namesFor)).toBeUndefined();
    expect(
      variantMissingParameterNames(row, variant, { schemaByCategory: new Map([['cat-1', schema]]) }, undefined),
    ).toBeUndefined();
  });
});

describe('descriptionPresentFor', () => {
  const row = (description: string | null, override?: string | null): BulkWizardRow =>
    ({
      product: { description },
      override: override === undefined ? {} : { overrides: { description: override } },
    }) as unknown as BulkWizardRow;

  it('should read the override first, a cleared one as none, then the master description', () => {
    const noAi = { generateDescription: false };
    expect(descriptionPresentFor(row('<p>Opis</p>'), null, noAi)).toBe(true);
    expect(descriptionPresentFor(row('<p> </p>'), null, noAi)).toBe(false);
    expect(descriptionPresentFor(row('Opis', null), null, noAi)).toBe(false);
    expect(descriptionPresentFor(row(null, 'Nowy opis'), null, noAi)).toBe(true);
  });

  it('should count a description AI writes for the batch', () => {
    expect(descriptionPresentFor(row(null), null, { generateDescription: true })).toBe(true);
  });
});
