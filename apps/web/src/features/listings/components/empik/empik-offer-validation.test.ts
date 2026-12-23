/**
 * Empik offer validation: tests
 *
 * @module features/listings/components/empik
 */
import { describe, expect, it } from 'vitest';

import type { OfferRowValidationInput } from '../../../../shared/plugins';
import {
  EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER,
  EMPIK_CARD_MISSING_PARAMETERS_BLOCKER,
  EMPIK_CARD_NO_DESCRIPTION_BLOCKER,
  EMPIK_CARD_NO_IMAGE_BLOCKER,
  EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER,
  EMPIK_MISSING_EAN_BLOCKER,
  EMPIK_CARD_PACK_QUANTITY_NOTICE,
  EMPIK_NEW_CARD_NOTICE,
  empikOfferValidation,
} from './empik-offer-validation';

function row(overrides: Partial<OfferRowValidationInput> = {}): OfferRowValidationInput {
  return {
    imageCount: 1,
    needsProductParameters: false,
    willLinkProductCard: true,
    title: 'Harry Potter',
    barcode: '9788380082113',
    catalogueConsulted: true,
    ...overrides,
  };
}

describe('empikOfferValidation', () => {
  it('should pass a row with an EAN that links an Empik card', () => {
    expect(empikOfferValidation.validateRow(row())).toEqual([]);
  });

  it('should block a row without an EAN, whatever the category outcome is (#4273)', () => {
    // The host's own `no-ean` chip only fires when its category check ran - a
    // category override (or the host resolving it at submit) skips that
    // check entirely, which is exactly when Empik's `EAN_REQUIRED` refusal
    // would otherwise go unflagged.
    expect(
      empikOfferValidation.validateRow(row({ barcode: '  ', willLinkProductCard: false }))
    ).toEqual([EMPIK_MISSING_EAN_BLOCKER]);
    expect(empikOfferValidation.validateRow(row({ barcode: undefined }))).toEqual([
      EMPIK_MISSING_EAN_BLOCKER,
    ]);
  });

  it('should not require an EAN for a bundle row - its components carry theirs', () => {
    expect(
      empikOfferValidation.validateRow(
        row({
          barcode: null,
          bundle: { components: [], suggestedCategoryId: null, chosenCategoryId: null },
        })
      )
    ).toEqual([]);
  });

  it('should only note a new card when a card-less row has what the card needs', () => {
    expect(empikOfferValidation.validateRow(row({ willLinkProductCard: false }))).toEqual([
      EMPIK_NEW_CARD_NOTICE,
    ]);
  });

  it('should block a new card without an image or with required attributes missing', () => {
    expect(
      empikOfferValidation.validateRow(
        row({ willLinkProductCard: false, imageCount: 0, needsProductParameters: true })
      )
    ).toEqual([
      EMPIK_NEW_CARD_NOTICE,
      EMPIK_CARD_NO_IMAGE_BLOCKER,
      EMPIK_CARD_MISSING_PARAMETERS_BLOCKER,
    ]);
  });

  it('should block a new card without a description, but not when the host did not tell', () => {
    expect(
      empikOfferValidation.validateRow(row({ willLinkProductCard: false, hasDescription: false }))
    ).toEqual([EMPIK_NEW_CARD_NOTICE, EMPIK_CARD_NO_DESCRIPTION_BLOCKER]);
    expect(
      empikOfferValidation.validateRow(row({ willLinkProductCard: false, hasDescription: true }))
    ).toEqual([EMPIK_NEW_CARD_NOTICE]);
  });

  it('should not ask for card attributes on a row that links an existing card', () => {
    expect(
      empikOfferValidation.validateRow(row({ imageCount: 0, needsProductParameters: true }))
    ).toEqual([]);
  });

  it('should not claim a missing card when no lookup ran', () => {
    expect(
      empikOfferValidation.validateRow(
        row({ willLinkProductCard: false, catalogueConsulted: false })
      )
    ).toEqual([]);
  });

  it('should apply the card checks to an EAN no lookup ran for, without claiming a new card', () => {
    expect(
      empikOfferValidation.validateRow(
        row({
          willLinkProductCard: false,
          catalogueConsulted: false,
          imageCount: 0,
          hasDescription: false,
          needsProductParameters: true,
        })
      )
    ).toEqual([
      EMPIK_CARD_NO_IMAGE_BLOCKER,
      EMPIK_CARD_NO_DESCRIPTION_BLOCKER,
      EMPIK_CARD_MISSING_PARAMETERS_BLOCKER,
    ]);
  });

  describe('pack quantity (#4631)', () => {
    const packQuantity = {
      id: '2039',
      name: 'Liczba sztuk w opakowaniu',
      type: 'integer' as const,
      required: false,
      restrictions: {},
    };

    it('should warn when a new card leaves it empty', () => {
      expect(
        empikOfferValidation.validateRow(
          row({ willLinkProductCard: false, categoryParameters: [packQuantity] })
        )
      ).toEqual([EMPIK_NEW_CARD_NOTICE, EMPIK_CARD_PACK_QUANTITY_NOTICE]);
      expect(
        empikOfferValidation.validateRow(
          row({
            willLinkProductCard: false,
            categoryParameters: [packQuantity],
            suppliedParameters: [{ id: '2039', values: [' '] }],
          })
        )
      ).toContain(EMPIK_CARD_PACK_QUANTITY_NOTICE);
    });

    it('should not warn once it has a value, or in a category without it', () => {
      expect(
        empikOfferValidation.validateRow(
          row({
            willLinkProductCard: false,
            categoryParameters: [packQuantity],
            suppliedParameters: [{ id: '2039', values: ['3'] }],
          })
        )
      ).toEqual([EMPIK_NEW_CARD_NOTICE]);
      expect(
        empikOfferValidation.validateRow(row({ willLinkProductCard: false, categoryParameters: [] }))
      ).toEqual([EMPIK_NEW_CARD_NOTICE]);
    });

    it('should not warn on a row that links an existing card', () => {
      expect(empikOfferValidation.validateRow(row({ categoryParameters: [packQuantity] }))).toEqual(
        []
      );
    });
  });

  it('should keep the new-card note advisory and the card checks blocking', () => {
    const byId = new Map(empikOfferValidation.blockers.map((blocker) => [blocker.id, blocker]));

    expect([...byId.keys()]).toEqual([
      EMPIK_MISSING_EAN_BLOCKER,
      EMPIK_NEW_CARD_NOTICE,
      EMPIK_CARD_NO_IMAGE_BLOCKER,
      EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER,
      EMPIK_CARD_NO_DESCRIPTION_BLOCKER,
      EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER,
      EMPIK_CARD_MISSING_PARAMETERS_BLOCKER,
      EMPIK_CARD_PACK_QUANTITY_NOTICE,
    ]);
    expect(byId.get(EMPIK_CARD_PACK_QUANTITY_NOTICE)?.advisory).toBe(true);
    expect(byId.get(EMPIK_CARD_PACK_QUANTITY_NOTICE)?.field).toBe('parameters');
    expect(byId.get(EMPIK_CARD_PACK_QUANTITY_NOTICE)?.parameterId).toBe('2039');
    expect(byId.get(EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER)?.field).toBe('parameters');
    expect(byId.get(EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER)?.field).toBe('images');
    expect(byId.get(EMPIK_NEW_CARD_NOTICE)?.advisory).toBe(true);
    expect(byId.get(EMPIK_CARD_NO_IMAGE_BLOCKER)?.advisory).toBeUndefined();
    expect(byId.get(EMPIK_MISSING_EAN_BLOCKER)?.advisory).toBeUndefined();
    expect(byId.get(EMPIK_MISSING_EAN_BLOCKER)?.field).toBe('ean');
    expect(empikOfferValidation.needsCategoryParameterSchema).toBe(true);
  });
});
