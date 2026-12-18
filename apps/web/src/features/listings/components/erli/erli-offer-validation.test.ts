/**
 * Erli offer-validation contract tests (#1096, #4456)
 *
 * Locks the missing-image blocker and the missing-category-parameter blocker:
 * Erli accepts a borrowed Allegro category only with the attributes that
 * category requires, and has no catalogue card to inherit them from, so a row
 * without them is blocked at Review instead of publishing an offer nobody can
 * buy. "Stan" is never asked for: the adapter writes it from the condition.
 *
 * @module features/listings/components/erli
 */
import { describe, expect, it } from 'vitest';

import type { CategoryParameterLike } from '../../../../shared/plugins';
import {
  describeErliMissingCategoryParameters,
  ERLI_MISSING_CATEGORY_PARAMETERS_BLOCKER,
  ERLI_MISSING_IMAGE_BLOCKER,
  erliOfferValidation,
  missingErliCategoryParameters,
} from './erli-offer-validation';

function param(
  id: string,
  name: string,
  extra: Partial<CategoryParameterLike> = {},
): CategoryParameterLike {
  return { id, name, type: 'string', required: true, restrictions: {}, ...extra };
}

const STAN = param('11323', 'Stan', { type: 'dictionary' });
const MARKA = param('128668', 'Marka', { type: 'dictionary' });
const KOD = param('224017', 'Kod producenta');
const WAGA = param('17448', 'Waga', { required: false });
const CONDITIONAL = param('999', 'Rozmiar dziecięcy', { dependsOn: { parameterId: '1' } });

describe('erliOfferValidation', () => {
  const base = {
    imageCount: 1,
    needsProductParameters: false,
    willLinkProductCard: false,
    title: 'An Erli offer title',
  };

  it('blocks a row whose master product carries no image', () => {
    expect(erliOfferValidation.validateRow({ ...base, imageCount: 0 })).toEqual([
      ERLI_MISSING_IMAGE_BLOCKER,
    ]);
  });

  it('passes a row with at least one image and no schema loaded', () => {
    expect(erliOfferValidation.validateRow(base)).toEqual([]);
  });

  it('blocks a row missing a required category parameter', () => {
    expect(
      erliOfferValidation.validateRow({
        ...base,
        categoryParameters: [STAN, MARKA],
        suppliedParameters: [],
      }),
    ).toEqual([ERLI_MISSING_CATEGORY_PARAMETERS_BLOCKER]);
  });

  it('blocks even when a catalogue card would be linked - Erli inherits nothing from it', () => {
    expect(
      erliOfferValidation.validateRow({
        ...base,
        willLinkProductCard: true,
        categoryParameters: [MARKA],
        suppliedParameters: [],
      }),
    ).toEqual([ERLI_MISSING_CATEGORY_PARAMETERS_BLOCKER]);
  });

  it('passes once every required parameter has a value (operator or mapping)', () => {
    expect(
      erliOfferValidation.validateRow({
        ...base,
        categoryParameters: [STAN, MARKA, KOD, WAGA, CONDITIONAL],
        suppliedParameters: [
          { id: '128668', valuesIds: ['128668_1'] },
          { id: '224017', values: ['ABC-1'] },
        ],
      }),
    ).toEqual([]);
  });

  it('does not block a bundle row - its components carry their own parameters', () => {
    expect(
      erliOfferValidation.validateRow({
        ...base,
        categoryParameters: [MARKA],
        suppliedParameters: [],
        bundle: { components: [], suggestedCategoryId: null, chosenCategoryId: null },
      }),
    ).toEqual([]);
  });

  it('opts INTO the host category-parameter schema fetch (#4456)', () => {
    expect(erliOfferValidation.needsCategoryParameterSchema).toBe(true);
  });

  it('declares both chips with namespaced ids', () => {
    expect(erliOfferValidation.blockers.map((b) => [b.id, b.field, b.tone])).toEqual([
      [ERLI_MISSING_IMAGE_BLOCKER, 'images', 'error'],
      [ERLI_MISSING_CATEGORY_PARAMETERS_BLOCKER, 'parameters', 'error'],
    ]);
  });
});

describe('missingErliCategoryParameters', () => {
  it('skips "Stan", the EAN slot, optional and conditional parameters', () => {
    const ean = param('225693', 'EAN (GTIN)');
    expect(
      missingErliCategoryParameters([STAN, ean, MARKA, WAGA, CONDITIONAL], []).map((p) => p.name),
    ).toEqual(['Marka']);
  });

  it('treats blank values and a half-filled range as missing', () => {
    const range = param('5', 'Długość', { type: 'float' });
    expect(
      missingErliCategoryParameters(
        [MARKA, KOD, range],
        [
          { id: '128668', valuesIds: [' '] },
          { id: '224017', values: [''] },
          { id: '5', rangeValue: { from: '1', to: '' } },
        ],
      ).map((p) => p.name),
    ).toEqual(['Marka', 'Kod producenta', 'Długość']);
  });
});

describe('describeErliMissingCategoryParameters', () => {
  it('lists the names the editor passes', () => {
    const copy = describeErliMissingCategoryParameters({ missingParameterNames: ['Marka'] });
    expect(copy.items).toEqual(['Marka']);
    expect(copy.title).toContain('Erli');
  });

  it('says the list could not be loaded when the editor reports null', () => {
    const copy = describeErliMissingCategoryParameters({ missingParameterNames: null });
    expect(copy.items).toBeUndefined();
    expect(copy.title).toMatch(/could not be loaded/);
  });

  it('never reads an empty list as "all filled" - it may cover product parameters only', () => {
    const empty = describeErliMissingCategoryParameters({ missingParameterNames: [] });
    const unknown = describeErliMissingCategoryParameters({});
    expect(empty).toEqual(unknown);
  });
});
