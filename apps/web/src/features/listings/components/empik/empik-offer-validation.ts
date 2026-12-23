/**
 * Empik offer validation
 *
 * Empik's row checks (#4278), declared once for the bulk Review step and the
 * single-offer wizard. A row without a card and without a category is blocked
 * by the host's own category check, so Empik adds only what a NEW product card
 * needs plus its own hard EAN requirement.
 *
 * Empik requires an EAN on EVERY offer, whatever the category outcome is
 * (`EAN_REQUIRED` at submit). The host's own `no-ean` chip only fires when the
 * category check ran (no operator category override and no product-tier
 * category pin, #4273) - when it did not, the host skips straight past the
 * barcode question, so `empik:missing-ean` is the only thing left to say so
 * before the submit fails. It is suppressed by the host (`bulk-policy.ts`)
 * when `no-ean` already fired, so a row never carries both.
 *
 * A card is created when Empik has no card for the row's barcode. The wizard
 * knows that only when the card lookup ran for this barcode and found nothing
 * (`catalogueConsulted`). When the lookup did not run for it (an EAN typed in
 * the row editor after Resolve), the card is unknown and the offer create
 * looks it up itself, so the row must already carry what a new card needs:
 * the card checks below apply, but `empik:new-card` is not claimed.
 *
 * The card checks are:
 *
 * - `empik:new-card` (advisory): OpenLinker sends a new product card to Empik
 *   and lists the offer once Empik accepts it, which can take a while.
 * - `empik:card-no-image`: a card needs a main image.
 * - `empik:card-image-not-public`: Empik downloads card images itself, so an
 *   image on the operator's own machine or network (a local shop at
 *   `http://localhost:8080`) is refused about half an hour after submit.
 * - `empik:card-no-description`: a card needs a description; nothing fills it
 *   when the master product has none and AI does not write one.
 * - `empik:card-missing-parameters`: the category's required card attributes
 *   are not all filled. The host decides this from the category schema and the
 *   values the operator or an attribute rule supplied; the attributes
 *   OpenLinker fills itself (title, description, images, VAT, ...) are not in
 *   that schema, so they are never asked for.
 * - `empik:card-value-not-in-list`: a value typed for an attribute whose list
 *   is too long to send (producer, brand) is not on that list (#4616). The
 *   host searches the list for each such value; only a settled "not there"
 *   counts.
 *
 * - `empik:card-pack-quantity-empty` (advisory): the category has "Liczba sztuk
 *   w opakowaniu" and the row sends no value (#4631). Empik's schema reports the
 *   attribute as optional, yet Empik refused a set's card without it, so this
 *   warns and does not block. OpenLinker fills it for a multipack only.
 *
 * The backend checks the same card before it is sent and refuses it naming
 * the attribute, so these chips only bring that answer forward.
 *
 * @module features/listings/components/empik
 */
import { getMessages, interpolate } from '../../../../shared/i18n';
import { isPublicImageUrl } from '../../lib/image-url';
import type {
  OfferBlockerCopy,
  OfferRowValidationInput,
  OfferValidationContribution,
} from '../../../../shared/plugins';

export const EMPIK_NEW_CARD_NOTICE = 'empik:new-card';
export const EMPIK_CARD_NO_IMAGE_BLOCKER = 'empik:card-no-image';
export const EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER = 'empik:card-image-not-public';
export const EMPIK_CARD_MISSING_PARAMETERS_BLOCKER = 'empik:card-missing-parameters';
export const EMPIK_CARD_NO_DESCRIPTION_BLOCKER = 'empik:card-no-description';
export const EMPIK_MISSING_EAN_BLOCKER = 'empik:missing-ean';
export const EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER = 'empik:card-value-not-in-list';
export const EMPIK_CARD_PACK_QUANTITY_NOTICE = 'empik:card-pack-quantity-empty';

/** Empik's "Liczba sztuk w opakowaniu" (`packQuantity` in the adapter's `empik.profile.ts`). */
const EMPIK_PACK_QUANTITY_PARAMETER_ID = '2039';

function copyOf(
  key:
    | 'newCard'
    | 'cardNoImage'
    | 'cardImageNotPublic'
    | 'cardNoDescription'
    | 'cardMissingParameters'
    | 'cardPackQuantityEmpty'
    | 'missingEan',
): OfferBlockerCopy {
  const copy = getMessages('listings').bulkBlockers.empik[key];
  return { title: copy.title, detail: copy.detail };
}

/** The lookup ran for this barcode and Empik has no card for it. */
function willCreateCard(input: OfferRowValidationInput): boolean {
  return (
    input.catalogueConsulted === true &&
    !input.willLinkProductCard &&
    input.barcodeMatchedCatalogue !== true
  );
}

/** No lookup ran for this barcode, so the create may still need a new card. */
function mayCreateCard(input: OfferRowValidationInput): boolean {
  return input.catalogueConsulted !== true && !input.willLinkProductCard;
}

/**
 * The category has the pack quantity and the row sends none. A category that
 * requires it is covered by the missing-parameters blocker.
 */
function packQuantityEmpty(input: OfferRowValidationInput): boolean {
  const parameter = input.categoryParameters?.find(
    (candidate) => candidate.id === EMPIK_PACK_QUANTITY_PARAMETER_ID,
  );
  if (!parameter || parameter.required) return false;
  const supplied = input.suppliedParameters?.find(
    (candidate) => candidate.id === EMPIK_PACK_QUANTITY_PARAMETER_ID,
  );
  return !supplied?.values?.some((value) => value.trim() !== '');
}

export const empikOfferValidation: OfferValidationContribution = {
  blockers: [
    {
      id: EMPIK_MISSING_EAN_BLOCKER,
      tone: 'error',
      field: 'ean',
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.missingEan;
      },
      describe: (): OfferBlockerCopy => copyOf('missingEan'),
    },
    {
      id: EMPIK_NEW_CARD_NOTICE,
      tone: 'info',
      advisory: true,
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.newCard;
      },
      describe: (): OfferBlockerCopy => copyOf('newCard'),
    },
    {
      id: EMPIK_CARD_NO_IMAGE_BLOCKER,
      tone: 'error',
      field: 'images',
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.cardNoImage;
      },
      describe: (): OfferBlockerCopy => copyOf('cardNoImage'),
    },
    {
      id: EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER,
      tone: 'error',
      field: 'images',
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.cardImageNotPublic;
      },
      describe: (): OfferBlockerCopy => copyOf('cardImageNotPublic'),
    },
    {
      id: EMPIK_CARD_NO_DESCRIPTION_BLOCKER,
      tone: 'error',
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.cardNoDescription;
      },
      describe: (): OfferBlockerCopy => copyOf('cardNoDescription'),
    },
    {
      id: EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER,
      tone: 'error',
      field: 'parameters',
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.cardValueNotInList;
      },
      describe: (context): OfferBlockerCopy => {
        const copy = getMessages('listings').bulkBlockers.empik.cardValueNotInList;
        const names = context.unlistedParameterNames ?? [];
        return {
          title: copy.title,
          detail:
            names.length > 0
              ? interpolate(copy.detail, { names: names.join(', ') })
              : copy.detailUnnamed,
        };
      },
    },
    {
      id: EMPIK_CARD_MISSING_PARAMETERS_BLOCKER,
      tone: 'error',
      field: 'parameters',
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.cardMissingParameters;
      },
      describe: (): OfferBlockerCopy => copyOf('cardMissingParameters'),
    },
    {
      id: EMPIK_CARD_PACK_QUANTITY_NOTICE,
      tone: 'warning',
      advisory: true,
      field: 'parameters',
      parameterId: EMPIK_PACK_QUANTITY_PARAMETER_ID,
      get label(): string {
        return getMessages('listings').empikOfferValidation.blockers.cardPackQuantityEmpty;
      },
      describe: (): OfferBlockerCopy => copyOf('cardPackQuantityEmpty'),
    },
  ],
  validateRow: (input) => {
    if (!input.barcode?.trim()) {
      // Empik's own hard requirement (#4273): every offer needs an EAN,
      // whatever the category outcome is - a bundle offer carries none of its
      // own and is exempt (its components carry theirs). The host suppresses
      // this when its own `no-ean` chip already covers the same row.
      return input.bundle ? [] : [EMPIK_MISSING_EAN_BLOCKER];
    }
    const knownNewCard = willCreateCard(input);
    if (!knownNewCard && !mayCreateCard(input)) {
      return [];
    }
    const ids: string[] = knownNewCard ? [EMPIK_NEW_CARD_NOTICE] : [];
    if (input.imageCount === 0) {
      ids.push(EMPIK_CARD_NO_IMAGE_BLOCKER);
    } else if (input.imageUrls?.some((url) => !isPublicImageUrl(url))) {
      ids.push(EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER);
    }
    // Only a computed `false` blocks: an absent answer is not "no description".
    if (input.hasDescription === false) {
      ids.push(EMPIK_CARD_NO_DESCRIPTION_BLOCKER);
    }
    if (input.needsProductParameters) {
      ids.push(EMPIK_CARD_MISSING_PARAMETERS_BLOCKER);
    }
    if (input.unlistedParameterNames?.length) {
      ids.push(EMPIK_CARD_VALUE_NOT_IN_LIST_BLOCKER);
    }
    if (packQuantityEmpty(input)) {
      ids.push(EMPIK_CARD_PACK_QUANTITY_NOTICE);
    }
    return ids;
  },
  // `needsProductParameters` is only computed when the host loads the
  // category's parameter schema.
  needsCategoryParameterSchema: true,
  packQuantityParameterId: EMPIK_PACK_QUANTITY_PARAMETER_ID,
};
