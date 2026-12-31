/**
 * InPost Von Halsky Offer Proposal Mapper
 *
 * Turns a create command into the body of `POST /offers`. Everything that InPost
 * would refuse is reported at once, before any request, so the operator fixes
 * the product in one go.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import {
  OfferCreateRejectedException,
  type CreateOfferCommand,
  type CreateOfferValidationError,
  type OfferParameter,
} from '@openlinker/core/listings';

import { VonHalskyOfferWriteRefusedException } from '../../domain/exceptions/vonhalsky-offer-write-refused.exception';
import { toVonHalskyGpsr } from '../../domain/policies/vonhalsky-gpsr.policy';
import {
  checkVonHalskyDescription,
  checkVonHalskyName,
  isPublicVonHalskyImageUrl,
  toVonHalskyTaxRate,
  VONHALSKY_MAX_IMAGES,
} from '../../domain/policies/vonhalsky-listing-rules.policy';
import {
  readVonHalskyPriceAmount,
  VONHALSKY_CURRENCY,
} from '../../domain/policies/vonhalsky-offer-write.policy';
import {
  VONHALSKY_BRAND_PARAMETER_ID,
  VONHALSKY_MPN_PARAMETER_ID,
} from '../../domain/types/vonhalsky-category.types';
import type {
  VonHalskyAttributeValue,
  VonHalskyOfferProposal,
} from '../../domain/types/vonhalsky-offer-proposal.types';
import { VONHALSKY_ADAPTER_KEY } from '../../vonhalsky.constants';

const MAX_QUANTITY = 999_999;
const MAX_BRAND = 100;
const MAX_MPN = 255;
/** The unit of a new offer. A later stock write keeps the unit that the offer has. */
const NEW_OFFER_UNIT = 'UNIT';

export function rejectVonHalskyListing(errors: CreateOfferValidationError[], statusCode = 0): never {
  throw new OfferCreateRejectedException(VONHALSKY_ADAPTER_KEY, statusCode, errors);
}

/** Throws `OfferCreateRejectedException` with every problem of the command. */
export function toVonHalskyOfferProposal(cmd: CreateOfferCommand): VonHalskyOfferProposal {
  const problems: CreateOfferValidationError[] = [];
  const report = (problem: CreateOfferValidationError | null): void => {
    if (problem !== null) {
      problems.push(problem);
    }
  };

  if (cmd.productSet !== undefined && cmd.productSet.length > 0) {
    report({ field: 'productSet', code: 'BUNDLE_NOT_SUPPORTED', message: 'InPost Von Halsky has no offer type for a bundle' });
  }
  if (!cmd.publishImmediately && cmd.stock > 0) {
    report({
      field: 'publishImmediately',
      code: 'DRAFT_NOT_SUPPORTED',
      message: 'InPost Von Halsky has no draft offers. Turn on publishing to list this product',
    });
  }

  const name = cmd.overrides?.title?.trim() ?? '';
  report(checkVonHalskyName(name));
  const description = cmd.overrides?.description?.trim() ?? '';
  report(checkVonHalskyDescription(description));

  const categoryId = cmd.overrides?.categoryId?.trim() ?? '';
  if (categoryId.length === 0) {
    report({ field: 'categoryId', code: 'CATEGORY_REQUIRED', message: 'Choose an InPost category' });
  }

  const parameters = cmd.parameters ?? [];
  const brand = readSingleValue(parameters, VONHALSKY_BRAND_PARAMETER_ID);
  if (brand === null) {
    report({ field: 'brand', code: 'BRAND_REQUIRED', message: 'InPost needs the brand of the product' });
  } else if (brand.length > MAX_BRAND) {
    report({ field: 'brand', code: 'BRAND_TOO_LONG', message: `InPost allows ${MAX_BRAND} characters in a brand` });
  }
  const mpn = readSingleValue(parameters, VONHALSKY_MPN_PARAMETER_ID);
  if (mpn !== null && mpn.length > MAX_MPN) {
    report({
      field: 'manufacturerProductNumber',
      code: 'MPN_TOO_LONG',
      message: `InPost allows ${MAX_MPN} characters in a manufacturer number`,
    });
  }
  const ean = cmd.variantBarcode?.trim() ?? '';
  if (ean.length === 0 && mpn === null) {
    report({ field: 'ean', code: 'EAN_OR_MPN_REQUIRED', message: 'InPost needs an EAN or a manufacturer number' });
  }

  const taxRateInfo = cmd.taxRate === undefined ? null : toVonHalskyTaxRate(cmd.taxRate);
  if (taxRateInfo === null) {
    report(
      cmd.taxRate === undefined
        ? {
            field: 'taxRate',
            code: 'TAX_RATE_REQUIRED',
            message: 'InPost needs a tax rate, and the product has none in the catalog',
          }
        : {
            field: 'taxRate',
            code: 'TAX_RATE_NOT_SUPPORTED',
            message:
              `InPost documents no value for the tax rate "${cmd.taxRate}". ` +
              'Create this offer in the InPost Merchant Portal',
          },
    );
  }

  const images = (cmd.overrides?.imageUrls ?? []).map((url) => url.trim()).filter((url) => url.length > 0);
  const hidden = images.filter((url) => !isPublicVonHalskyImageUrl(url));
  if (images.length === 0) {
    report({ field: 'images', code: 'IMAGE_REQUIRED', message: 'InPost needs at least one image' });
  } else if (hidden.length > 0) {
    report({
      field: 'images',
      code: 'IMAGE_NOT_PUBLIC',
      message: `InPost can download an image only from a public https address. Not usable: ${hidden.length} of ${images.length}`,
    });
  }

  let amount = 0;
  try {
    amount = readVonHalskyPriceAmount({ amount: String(cmd.price.amount), currency: cmd.price.currency });
  } catch (error) {
    if (!(error instanceof VonHalskyOfferWriteRefusedException)) {
      throw error;
    }
    report({ field: 'price', code: 'PRICE_NOT_VALID', message: error.message });
  }

  if (problems.length > 0 || brand === null || taxRateInfo === null) {
    return rejectVonHalskyListing(problems);
  }

  const attributes = toAttributes(parameters);
  const gpsr = toVonHalskyGpsr(cmd.gpsr);
  return {
    externalId: cmd.internalVariantId,
    product: {
      name,
      description,
      brand,
      categoryId,
      ...(ean.length === 0 ? {} : { ean }),
      ...(mpn === null ? {} : { manufacturerProductNumber: mpn }),
      ...(attributes.length === 0 ? {} : { attributes }),
    },
    stock: { quantity: Math.min(Math.max(Math.trunc(cmd.stock), 0), MAX_QUANTITY), unit: NEW_OFFER_UNIT },
    price: { grossPrice: { amount, currency: VONHALSKY_CURRENCY }, taxRateInfo },
    images: images.slice(0, VONHALSKY_MAX_IMAGES).map((fileUrl, index) => ({
      fileName: toFileName(fileUrl, index + 1),
      fileUrl,
      priority: index + 1,
    })),
    ...(gpsr === null ? {} : { gpsr }),
  };
}

function readValues(parameter: OfferParameter): string[] {
  const values = parameter.valuesIds?.length ? parameter.valuesIds : (parameter.values ?? []);
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

function readSingleValue(parameters: readonly OfferParameter[], id: string): string | null {
  const parameter = parameters.find((candidate) => candidate.id === id);
  return parameter === undefined ? null : (readValues(parameter)[0] ?? null);
}

/** A dictionary attribute goes out as the ids of its options, any other as typed. */
function toAttributes(parameters: readonly OfferParameter[]): VonHalskyAttributeValue[] {
  return parameters
    .filter(({ id }) => id !== VONHALSKY_BRAND_PARAMETER_ID && id !== VONHALSKY_MPN_PARAMETER_ID)
    .map((parameter) => ({ id: parameter.id, values: readValues(parameter) }))
    .filter(({ values }) => values.length > 0);
}

/** InPost wants a file name of 5 to 500 characters. */
function toFileName(url: string, position: number): string {
  const last = new URL(url).pathname.split('/').pop() ?? '';
  return /^[\w.-]{1,490}\.\w{2,5}$/.test(last) && last.length >= 5 ? last : `image-${position}.jpg`;
}
