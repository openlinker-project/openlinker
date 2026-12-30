/**
 * InPost Von Halsky GPSR Policy
 *
 * Turns the product's safety data into InPost's `gpsr` object. The data is a
 * legal statement of the seller, so nothing is filled in or guessed: a part
 * that InPost would refuse is left out, and an empty object is never sent.
 * `doesNotRequireGpsrInfo` is never sent either, because only the seller can
 * claim that exemption.
 *
 * InPost has no field for an importer and none for certificate names.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { GpsrAddress, GpsrParty, ProductGpsr } from '@openlinker/core/products';

const MAX_PARTY_TEXT = 500;
const MAX_SAFETY_TEXT = 100_000;
const MAX_UNSTRUCTURED_ADDRESS = 300;

type Json = Record<string, unknown>;

/**
 * The address in InPost's structured form, or null when a part is missing or
 * the building number is not certain. InPost refuses the whole offer for an
 * incomplete one. A number is certain only at the end of a street that has no
 * other digit: `3 Maja 5` and `Lipowa 5/7` are not.
 */
export function toVonHalskyAddress(address: GpsrAddress): Json | null {
  const { street, city, postalCode, countryCode } = address;
  const match = /^(\D{2,}?)\s+(\d{1,5}[A-Za-z]?)$/.exec(street?.trim() ?? '');
  if (
    match === null ||
    !hasLength(city, 2, 255) ||
    !hasLength(postalCode, 3, 10) ||
    !/^[A-Z]{2}$/.test(countryCode ?? '')
  ) {
    return null;
  }
  return { street: match[1].trim(), building: match[2], city, postCode: postalCode, countryCode };
}

function hasLength(value: string | undefined, min: number, max: number): value is string {
  return value !== undefined && value.length >= min && value.length <= max;
}

function toParty(party: GpsrParty): Json {
  const { address } = party;
  const structured = address === undefined ? null : toVonHalskyAddress(address);
  const line =
    address === undefined
      ? ''
      : [address.street, [address.postalCode, address.city].filter(Boolean).join(' '), address.countryCode]
          .filter((part) => part !== undefined && part.length > 0)
          .join(', ');
  const phone = party.phone?.replace(/[\s()-]/g, '');
  return {
    name: party.name.slice(0, MAX_PARTY_TEXT),
    ...(party.email === undefined ? {} : { email: party.email }),
    ...(phone !== undefined && /^\+\d{3,15}$/.test(phone) ? { phone } : {}),
    ...(/^[A-Z]{2}$/.test(address?.countryCode ?? '') ? { countryCode: address?.countryCode } : {}),
    ...(structured !== null
      ? { address: structured }
      : line.length > 0
        ? { unstructuredAddress: line.slice(0, MAX_UNSTRUCTURED_ADDRESS) }
        : {}),
  };
}

/** Null when the product has nothing that InPost can take. */
export function toVonHalskyGpsr(gpsr: ProductGpsr | undefined): Json | null {
  const { producer, responsiblePerson, safetyInformation } = gpsr ?? {};
  const text = safetyInformation?.text?.slice(0, MAX_SAFETY_TEXT);
  // InPost requires the producer's email, and the responsible person sits inside the producer.
  const manufacturer =
    producer?.email === undefined
      ? null
      : {
          ...toParty(producer),
          ...(responsiblePerson === undefined
            ? {}
            : { responsiblePersonDetails: toParty(responsiblePerson) }),
        };
  const result: Json = {
    ...(manufacturer === null ? {} : { manufacturer }),
    ...(text === undefined ? {} : { safetyInformation: text }),
  };
  return Object.keys(result).length > 0 ? result : null;
}
