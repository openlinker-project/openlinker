/**
 * InPost Von Halsky offer validation
 *
 * What InPost needs before it can publish an offer, checked in the bulk wizard
 * before the submit. The adapter checks the same limits again in
 * `libs/integrations/inpost-vonhalsky/src/domain/policies/vonhalsky-listing-rules.policy.ts`,
 * and `scripts/check-vonhalsky-listing-rules-mirror.mjs` keeps the two equal.
 *
 * An input that the wizard does not have yet (`undefined`) blocks nothing.
 *
 * @module plugins/inpost-vonhalsky
 */
import { formatPlural, getLocale, type ResolvedCopy } from '../../shared/i18n';
import type {
  CategoryParameterLike,
  OfferBlockerCopy,
  OfferBlockerDescribeContext,
  OfferBlockerDescriptor,
  OfferBlockerField,
  OfferValidationContribution,
  SuppliedParameterLike,
} from '../../shared/plugins';
import { getVonHalskyMessages } from './messages';

export const VONHALSKY_MAX_NAME = 150;
export const VONHALSKY_MIN_DESCRIPTION = 100;
export const VONHALSKY_MAX_DESCRIPTION = 100_000;

/** The adapter shows these two product fields as parameters of every category. */
const BRAND_PARAMETER_ID = 'product.brand';
const MPN_PARAMETER_ID = 'product.manufacturerProductNumber';

/** Names that only resolve inside the seller's own network. */
const LOCAL_HOST_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home'];

type Copy = ResolvedCopy<ReturnType<typeof getVonHalskyMessages>>['offerValidation'];
type BlockerKey = keyof Copy['labels'] & string;

const copyOf = (): Copy => getVonHalskyMessages().offerValidation;
const idOf = (key: BlockerKey): string => `inpost-vonhalsky:${key}`;

/**
 * The length of a description after InPost's plain-text conversion. Close, not
 * exact: the server decides, so an unclear case counts more characters here.
 */
export function plainTextLength(html: string): number {
  return html
    .replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<li\b/gi, '- <li')
    .replace(/<\/?(p|div|li|ul|ol|br|h[1-6]|tr|td|th)\b[^>]*>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&(#\d+|#x[\da-f]+|[a-z]\w*);/gi, 'x')
    .replace(/\s+/g, ' ')
    .trim().length;
}

/** InPost downloads each image, so its address must be `https` with a public name. */
export function isPublicImageUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    host.includes('.') &&
    !host.startsWith('[') &&
    !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) &&
    !LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}

/** InPost documents tax rates in percent only, so `zw`, `np` and `oo` have no value there. */
export function isSupportedTaxRate(rate: string): boolean {
  return /^\d{1,2}(\.\d{1,2})?$/.test(rate.trim());
}

function hasValue(id: string, supplied: readonly SuppliedParameterLike[]): boolean {
  const parameter = supplied.find((candidate) => candidate.id === id);
  return [...(parameter?.valuesIds ?? []), ...(parameter?.values ?? [])].some(
    (value) => value.trim() !== '',
  );
}

/** Required attributes without a value, in the order of the category. The brand has its own blocker. */
function missingAttributes(
  schema: readonly CategoryParameterLike[],
  supplied: readonly SuppliedParameterLike[],
): CategoryParameterLike[] {
  return schema.filter(
    ({ id, required, dependsOn }) =>
      required && dependsOn === undefined && id !== BRAND_PARAMETER_ID && !hasValue(id, supplied),
  );
}

function describeMissingAttributes({ missingParameterNames: names }: OfferBlockerDescribeContext): OfferBlockerCopy {
  const copy = copyOf().missingAttributes;
  return names === undefined || names === null || names.length === 0
    ? { title: copy.title, detail: copy.detail }
    : { title: formatPlural(names.length, copy.listTitle, getLocale()), detail: copy.listDetail, items: names };
}

function blocker(
  key: BlockerKey,
  field: OfferBlockerField | undefined,
  describe: OfferBlockerDescriptor['describe'],
): OfferBlockerDescriptor {
  return {
    id: idOf(key),
    tone: 'error',
    // A getter, so the label is read in the language that is active when the chip renders.
    get label(): string {
      return copyOf().labels[key];
    },
    ...(field === undefined ? {} : { field }),
    describe,
  };
}

const sentence =
  (key: Exclude<BlockerKey, 'missingAttributes'>) =>
  (): OfferBlockerCopy => {
    const { title, detail } = copyOf()[key];
    return { title, detail };
  };

export const vonHalskyOfferValidation: OfferValidationContribution = {
  blockers: [
    blocker('titleTooLong', 'title', sentence('titleTooLong')),
    blocker('descriptionTooShort', 'description', sentence('descriptionTooShort')),
    blocker('descriptionTooLong', 'description', sentence('descriptionTooLong')),
    blocker('noImage', 'images', sentence('noImage')),
    blocker('privateImage', 'images', sentence('privateImage')),
    blocker('noBrand', 'parameters', sentence('noBrand')),
    blocker('missingAttributes', 'parameters', describeMissingAttributes),
    blocker('noEanOrMpn', 'ean', sentence('noEanOrMpn')),
    // The rate comes from the product catalog, so no field of the editor can fix these two.
    blocker('noTaxRate', undefined, sentence('noTaxRate')),
    blocker('taxRateNotSupported', undefined, sentence('taxRateNotSupported')),
  ],
  validateRow: (input) => {
    const { description, imageUrls, taxRate, categoryParameters: schema } = input;
    const supplied = input.suppliedParameters ?? [];
    const found: BlockerKey[] = [];

    if (input.title.trim().length > VONHALSKY_MAX_NAME) {
      found.push('titleTooLong');
    }
    if (description !== undefined) {
      const length = plainTextLength(description ?? '');
      if (length < VONHALSKY_MIN_DESCRIPTION) {
        found.push('descriptionTooShort');
      } else if (length > VONHALSKY_MAX_DESCRIPTION) {
        found.push('descriptionTooLong');
      }
    }
    if (input.imageCount === 0) {
      found.push('noImage');
    } else if (imageUrls?.some((url) => !isPublicImageUrl(url))) {
      found.push('privateImage');
    }
    // Without the category's parameter list there is no field to fill. The host reports that itself.
    if (schema !== undefined) {
      if (!hasValue(BRAND_PARAMETER_ID, supplied)) {
        found.push('noBrand');
      }
      if (missingAttributes(schema, supplied).length > 0) {
        found.push('missingAttributes');
      }
      if (input.barcode === null && !hasValue(MPN_PARAMETER_ID, supplied)) {
        found.push('noEanOrMpn');
      }
    }
    if (taxRate === null) {
      found.push('noTaxRate');
    } else if (taxRate !== undefined && !isSupportedTaxRate(taxRate)) {
      found.push('taxRateNotSupported');
    }
    return found.map(idOf);
  },
  needsCategoryParameterSchema: true,
  missingParameterNames: (schema, supplied) => missingAttributes(schema, supplied).map(({ name }) => name),
};
