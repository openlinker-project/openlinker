/**
 * InPost Von Halsky Listing Rules Policy
 *
 * What InPost needs before it can publish an offer. A create and a content
 * change use the same rules. The offer wizard checks the same limits before the
 * submit, in `apps/web/src/plugins/inpost-vonhalsky/vonhalsky-offer-validation.ts`.
 *
 * The 100-character minimum is not in the specification. InPost accepts a
 * shorter description, keeps the offer `PENDING` and reports a validation error.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { CreateOfferValidationError } from '@openlinker/core/listings';

export const VONHALSKY_MAX_NAME = 150;
export const VONHALSKY_MIN_DESCRIPTION = 100;
export const VONHALSKY_MAX_DESCRIPTION = 100_000;
export const VONHALSKY_MAX_IMAGES = 20;

/** Names that only resolve inside the seller's own network. */
const LOCAL_HOST_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home'];

export function checkVonHalskyName(name: string): CreateOfferValidationError | null {
  const length = name.trim().length;
  if (length === 0) {
    return { field: 'title', code: 'TITLE_REQUIRED', message: 'InPost needs a title' };
  }
  return length > VONHALSKY_MAX_NAME
    ? {
        field: 'title',
        code: 'TITLE_TOO_LONG',
        message: `InPost allows ${VONHALSKY_MAX_NAME} characters in a title, and this one has ${length}`,
      }
    : null;
}

export function checkVonHalskyDescription(description: string): CreateOfferValidationError | null {
  const length = description.trim().length;
  if (length < VONHALSKY_MIN_DESCRIPTION) {
    return {
      field: 'description',
      code: 'DESCRIPTION_TOO_SHORT',
      message:
        `InPost needs a description in Polish with at least ${VONHALSKY_MIN_DESCRIPTION} characters, ` +
        `and this one has ${length}`,
    };
  }
  return length > VONHALSKY_MAX_DESCRIPTION
    ? {
        field: 'description',
        code: 'DESCRIPTION_TOO_LONG',
        message: `InPost allows ${VONHALSKY_MAX_DESCRIPTION} characters in a description, and this one has ${length}`,
      }
    : null;
}

/**
 * The tax rate as InPost writes it, for example `23%`. Null for a rate that has
 * no percentage (`zw`, `np`, `oo`): InPost documents no value for exempt goods,
 * and a wrong rate would tax a real sale wrongly.
 */
export function toVonHalskyTaxRate(rate: string): string | null {
  const text = rate.trim();
  return /^\d{1,2}(\.\d{1,2})?$/.test(text) ? `${text}%` : null;
}

/** InPost downloads each image, so its address must be `https` with a public name. */
export function isPublicVonHalskyImageUrl(raw: string): boolean {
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
