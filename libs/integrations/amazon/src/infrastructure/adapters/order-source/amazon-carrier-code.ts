/**
 * Amazon Carrier Codes
 *
 * `confirmShipment` needs Amazon's own `carrierCode`. A label bought through an
 * OpenLinker carrier names that carrier's connection `platformType` and, when
 * known, the real carrier-of-record (`DispatchCarrierHint`); this table turns
 * it into Amazon's code. Anything
 * not listed goes as `Other` with the carrier's name, which Amazon accepts but
 * may not track, so a carrier sellers use often belongs in the table.
 *
 * The code values are Amazon's published carrier names for these carriers;
 * confirm them on a live account when #4178 is verified (a wrong code is
 * accepted but hurts the seller's valid-tracking rate).
 *
 * @module libs/integrations/amazon/src/infrastructure/adapters/order-source
 */

import type { DispatchCarrierHint } from '@openlinker/core/orders';

export const AMAZON_OTHER_CARRIER_CODE = 'Other';

/**
 * Keyed by carrier name: the canonical carrier-of-record (`KnownCarrier`, e.g.
 * `'dpd'`) and an own-contract connection's `platformType` share one
 * vocabulary, so one table serves both. The DPD plugin's platformType is
 * `'dpd'`; `'dpd-polska'` stays for any hint that still carries it.
 */
// Codes from Amazon's CarrierCode enumeration (amzn-base.xsd, release_1_9).
// Poczta Polska, ORLEN, Meest and Nova Post have no code there, so they keep
// `Other` + their name rather than a guessed one.
export const AMAZON_CARRIER_CODE_BY_PLATFORM_TYPE: Readonly<Record<string, string>> = {
  inpost: 'InPost',
  dpd: 'DPD',
  'dpd-polska': 'DPD',
  dhl: 'DHL',
  ups: 'UPS',
  gls: 'GLS',
  fedex: 'FedEx',
};

/**
 * Resolve Amazon's carrier code from the dispatch hint. The real
 * carrier-of-record wins over the connection's platformType, which for a
 * broker names the broker rather than the courier (#4496).
 */
export function resolveAmazonCarrier(hint: DispatchCarrierHint | undefined): {
  readonly carrierCode: string;
  readonly carrierName?: string;
} {
  const name = hint?.carrier ?? hint?.platformType;
  const known =
    (hint?.carrier ? AMAZON_CARRIER_CODE_BY_PLATFORM_TYPE[hint.carrier] : undefined) ??
    (hint?.platformType ? AMAZON_CARRIER_CODE_BY_PLATFORM_TYPE[hint.platformType] : undefined);
  if (known !== undefined) {
    return { carrierCode: known };
  }
  return { carrierCode: AMAZON_OTHER_CARRIER_CODE, carrierName: name ?? 'Carrier' };
}
