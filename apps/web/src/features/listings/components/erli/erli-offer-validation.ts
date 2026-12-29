/**
 * Erli offer validation
 *
 * Declares Erli's per-row blockers and the pure row validator, in ONE place
 * (#1096). Consumed by the bulk Review step via the plugin's
 * `platform.offerValidation` slot, so the rules live with the other Erli
 * offer-field logic.
 *
 * - `erli:missing-image` - Erli's `POST /products/{id}` requires at least one
 *   image, so a row whose master product carries none is blocked.
 * - `erli:missing-category-parameters` (#4456) - Erli borrows Allegro's
 *   category ids, and it accepts the category only when the offer carries the
 *   attributes that category requires (brand, product code...). An offer
 *   without them is created, answers 202, and then can never be bought
 *   (`buyableProblems: ['category']`). Unlike Allegro, Erli has no catalogue
 *   card to inherit product parameters from, so a linked card exempts nothing
 *   here. The rule mirrors the core builder's own: required, not conditional on
 *   another parameter, and not one the adapter writes itself ("Stan" comes from
 *   the offer's condition).
 *
 * @module features/listings/components/erli
 */
import { formatPlural, getLocale, getMessages } from '../../../../shared/i18n';
import { isEanParameterName } from '../auto-prefill-parameters';
import type {
  CategoryParameterLike,
  OfferBlockerCopy,
  OfferBlockerDescribeContext,
  OfferValidationContribution,
  SuppliedParameterLike,
} from '../../../../shared/plugins';

export const ERLI_MISSING_IMAGE_BLOCKER = 'erli:missing-image';
export const ERLI_MISSING_CATEGORY_PARAMETERS_BLOCKER = 'erli:missing-category-parameters';

/**
 * "Stan" (condition). The Erli adapter writes it from the offer's condition
 * (`AdapterSuppliedParametersReader`), so it is never missing - asking the
 * operator for it would block on a value the publish always carries.
 */
const ERLI_ADAPTER_SUPPLIED_PARAMETER_IDS: readonly string[] = ['11323'];

function hasValue(supplied: SuppliedParameterLike | undefined): boolean {
  if (supplied === undefined) return false;
  if (supplied.valuesIds?.some((id) => id.trim() !== '')) return true;
  if (supplied.values?.some((v) => v.trim() !== '')) return true;
  const range = supplied.rangeValue;
  return range !== undefined && range.from.trim() !== '' && range.to.trim() !== '';
}

/**
 * The category's required parameters the row still has no value for, in
 * schema order. `supplied` is what the operator entered plus what the
 * connection's attribute mappings will fill, as the host computes it.
 */
export function missingErliCategoryParameters(
  schema: readonly CategoryParameterLike[],
  supplied: readonly SuppliedParameterLike[],
): CategoryParameterLike[] {
  const byId = new Map(supplied.map((p) => [p.id, p]));
  return schema.filter(
    (p) =>
      p.required &&
      p.dependsOn === undefined &&
      !ERLI_ADAPTER_SUPPLIED_PARAMETER_IDS.includes(p.id) &&
      // The EAN/GTIN slot is filled from the offer's own EAN at submit (#1741)
      // and has no field of its own in the editor.
      !isEanParameterName(p.name) &&
      !hasValue(byId.get(p.id)),
  );
}

/**
 * The missing-category-parameter sentence. The editor passes the names it can
 * see; an empty list is read as "not checked here" rather than "all filled",
 * because the editor's list covers product parameters only while this blocker
 * also counts required offer parameters.
 */
export function describeErliMissingCategoryParameters(
  context: OfferBlockerDescribeContext,
): OfferBlockerCopy {
  const copy = getMessages('listings').bulkBlockers.erli.missingCategoryParameters;
  const names = context.missingParameterNames;
  if (names === null) return { title: copy.notLoadedTitle, detail: copy.notLoadedDetail };
  if (names === undefined || names.length === 0) {
    return { title: copy.notCheckedTitle, detail: copy.notCheckedDetail };
  }
  return {
    title: formatPlural(names.length, copy.listTitle, getLocale()),
    detail: copy.listDetail,
    items: names,
  };
}

export const erliOfferValidation: OfferValidationContribution = {
  blockers: [
    {
      id: ERLI_MISSING_IMAGE_BLOCKER,
      tone: 'error',
      // A getter, so the label is read in the language active when the chip renders.
      get label(): string {
        return getMessages('listings').erliOfferValidation.blockers.noImage;
      },
      field: 'images',
      describe: (): OfferBlockerCopy => {
        const copy = getMessages('listings').bulkBlockers.erli.missingImage;
        return { title: copy.title, detail: copy.detail };
      },
    },
    {
      id: ERLI_MISSING_CATEGORY_PARAMETERS_BLOCKER,
      tone: 'error',
      get label(): string {
        return getMessages('listings').erliOfferValidation.blockers.missingCategoryParameters;
      },
      field: 'parameters',
      describe: describeErliMissingCategoryParameters,
    },
  ],
  validateRow: (input) => {
    const blockers: string[] = [];
    if (input.imageCount === 0) {
      blockers.push(ERLI_MISSING_IMAGE_BLOCKER);
    }
    // No schema means nothing could be checked; the host reports that itself
    // (`params-not-checked`), so this rule stays silent rather than guessing.
    if (
      !input.bundle &&
      input.categoryParameters &&
      missingErliCategoryParameters(input.categoryParameters, input.suppliedParameters ?? [])
        .length > 0
    ) {
      blockers.push(ERLI_MISSING_CATEGORY_PARAMETERS_BLOCKER);
    }
    return blockers;
  },
  // The required-parameter rule above reads the category schema, so the host
  // has to fetch it for an Erli batch too (#4456).
  needsCategoryParameterSchema: true,
  adapterSuppliedParameterIds: ERLI_ADAPTER_SUPPLIED_PARAMETER_IDS,
  missingParameterNames: (schema, supplied) =>
    missingErliCategoryParameters(schema, supplied).map((p) => p.name),
};
