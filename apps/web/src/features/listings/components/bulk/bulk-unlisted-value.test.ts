/**
 * Review-step block for a value typed for a parameter whose value list is too
 * long to send (Empik producer, brand) and that the list does not hold (#4616).
 */
import { describe, expect, it } from 'vitest';
import type { ProductVariant } from '../../../products';
import type { CategoryParameterLike } from '../../../../shared/plugins';
import {
  EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER,
  empikOfferValidation,
} from '../empik/empik-offer-validation';
import {
  listedValueKey,
  recomputeVariantBlockers,
  searchedParameterValuesFor,
  unlistedParameterNamesFor,
  type ListedValueState,
  type PreflightContext,
} from './bulk-policy';
import type { BulkVariantRow, BulkWizardConfig, BulkWizardRow } from './bulk-wizard.types';

const PRODUCER: CategoryParameterLike = {
  id: '600',
  name: 'Producent',
  type: 'string',
  required: true,
  valueSearch: true,
  restrictions: {},
};
const COLOUR: CategoryParameterLike = {
  id: '700',
  name: 'Kolor',
  type: 'string',
  required: false,
  restrictions: {},
};

function makeVariant(producer: string | null, over: Partial<BulkVariantRow> = {}): BulkVariantRow {
  const variant = {
    id: 'ol_variant_1',
    productId: 'prod_1',
    sku: 'OL-1',
    attributes: {},
    ean: '5907436063553',
    gtin: null,
    price: 100,
  } as unknown as ProductVariant;
  return {
    variantId: 'ol_variant_1',
    variant,
    ean: '5907436063553',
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
    override: {
      overrides: {
        categoryId: 'cat-1',
        parameters: [
          ...(producer === null ? [] : [{ id: '600', values: [producer], section: 'product' as const }]),
          { id: '700', values: ['Zielony'], section: 'product' as const },
        ],
      },
    },
    ...over,
  };
}

function makeRow(variant: BulkVariantRow): BulkWizardRow {
  return {
    productId: 'prod_1',
    product: {
      id: 'prod_1',
      name: 'Wkrętarka',
      description: '<p>Opis</p>',
      images: ['https://cdn.example.com/a.jpg'],
    } as unknown as BulkWizardRow['product'],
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

function context(state?: ListedValueState, value = 'XyzNieistniejacy'): PreflightContext {
  return {
    catalogueConsulted: true,
    schemaByCategory: new Map([['cat-1', [PRODUCER, COLOUR]]]),
    ...(state ? { listedValueLookup: new Map([[listedValueKey('cat-1', '600', value), state]]) } : {}),
  };
}

function blockers(variant: BulkVariantRow, ctx: PreflightContext): string[] {
  return recomputeVariantBlockers(
    makeRow(variant),
    variant,
    CONFIG,
    new Map(),
    empikOfferValidation.validateRow,
    false,
    false,
    ctx,
  );
}

describe('searchedParameterValuesFor', () => {
  it('should collect only the values of searched-list parameters', () => {
    const variant = makeVariant('Bosch');
    expect(searchedParameterValuesFor(makeRow(variant), variant, context())).toEqual([
      { categoryId: 'cat-1', parameterId: '600', parameterName: 'Producent', value: 'Bosch' },
    ]);
  });

  it('should skip a parameter without a value', () => {
    const variant = makeVariant(null);
    expect(searchedParameterValuesFor(makeRow(variant), variant, context())).toEqual([]);
  });
});

describe('unlistedParameterNamesFor', () => {
  it('should name a parameter only when the search settled on "not on the list"', () => {
    const variant = makeVariant('XyzNieistniejacy');
    const row = makeRow(variant);
    expect(unlistedParameterNamesFor(row, variant, context('unlisted'))).toEqual(['Producent']);
    expect(unlistedParameterNamesFor(row, variant, context('listed'))).toEqual([]);
    expect(unlistedParameterNamesFor(row, variant, context('pending'))).toEqual([]);
    expect(unlistedParameterNamesFor(row, variant, context('unknown'))).toEqual([]);
  });
});

describe('Empik: value not on the list (#4616)', () => {
  it('should block a row that creates a card with a producer Empik does not know', () => {
    const variant = makeVariant('XyzNieistniejacy');
    expect(blockers(variant, context('unlisted'))).toContain(EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER);
  });

  it('should not block when the value is on the list', () => {
    const variant = makeVariant('XyzNieistniejacy');
    expect(blockers(variant, context('listed'))).not.toContain(EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER);
  });

  it('should not block a row that links an existing card, which sends no card attributes', () => {
    const variant = makeVariant('XyzNieistniejacy', { resolvedProductCardId: 'card-1' });
    expect(
      empikOfferValidation.validateRow({
        imageCount: 1,
        needsProductParameters: false,
        willLinkProductCard: true,
        title: 'Wkrętarka',
        barcode: '5907436063553',
        catalogueConsulted: true,
        unlistedParameterNames: ['Producent'],
      }),
    ).not.toContain(EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER);
    expect(variant.resolvedProductCardId).toBe('card-1');
  });

  it('should name the parameter in the blocker sentence', () => {
    const descriptor = empikOfferValidation.blockers.find(
      (blocker) => blocker.id === EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER,
    );
    expect(descriptor?.field).toBe('parameters');
    expect(descriptor?.describe?.({ unlistedParameterNames: ['Producent'] }).detail).toContain(
      'Producent',
    );
  });
});
