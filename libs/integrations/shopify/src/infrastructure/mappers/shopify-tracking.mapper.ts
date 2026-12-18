/**
 * Shopify Tracking Mapper
 *
 * The `trackingInfo` of a fulfillment. The URL is ALWAYS sent: given a number
 * and no URL, Shopify guesses the carrier from the number and stored a FedEx
 * link for an InPost parcel (live, L-F3). Known carriers get their own tracking
 * page; an unknown one gets a carrier-neutral tracking lookup rather than
 * nothing, because "nothing" is exactly what makes Shopify guess.
 *
 * The carrier comes from the dispatch event's neutral `DispatchCarrierHint`:
 * the shipment's carrier-of-record when known, else the `platformType` of the
 * shipping connection that bought the label.
 *
 * @module libs/integrations/shopify/src/infrastructure/mappers
 */

import type { DispatchCarrierHint } from '@openlinker/core/orders';

export interface ShopifyTrackingInfo {
  readonly number: string;
  readonly company: string;
  readonly url: string;
}

// Keyed by carrier name: the canonical carrier-of-record (`KnownCarrier`) and
// an own-contract connection's platformType share one vocabulary. `company` is
// the name Shopify lists among its supported tracking companies, spelt exactly
// as listed (capitalisation matters: InPost is "Inpost"). A carrier Shopify does
// not list keeps its own name plus a tracking URL, which Shopify accepts.
const CARRIERS: Readonly<Record<string, { company: string; url: (n: string) => string }>> = {
  inpost: {
    company: 'Inpost',
    url: (n) => `https://inpost.pl/sledzenie-przesylek?number=${encodeURIComponent(n)}`,
  },
  dpd: {
    company: 'DPD',
    url: (n) => `https://tracktrace.dpd.com.pl/parcelDetails?typ=1&p1=${encodeURIComponent(n)}`,
  },
  dhl: {
    company: 'DHL Express',
    url: (n) => `https://mojadhl.dhl.com.pl/?awb=${encodeURIComponent(n)}`,
  },
  ups: {
    company: 'UPS',
    url: (n) => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}`,
  },
  gls: {
    company: 'GLS',
    url: (n) => `https://gls-group.com/PL/pl/sledzenie-paczek?match=${encodeURIComponent(n)}`,
  },
  fedex: {
    company: 'FedEx',
    url: (n) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}`,
  },
  orlen: {
    company: 'ORLEN Paczka',
    url: (n) => `https://nadaj.orlenpaczka.pl/?numer=${encodeURIComponent(n)}`,
  },
  'poczta-polska': {
    company: 'Poczta Polska',
    url: (n) => `https://emonitoring.poczta-polska.pl/?numer=${encodeURIComponent(n)}`,
  },
};

/**
 * The real carrier-of-record wins over the connection's platformType, which
 * for a broker names the broker rather than the courier (#4496).
 */
export function buildShopifyTrackingInfo(
  trackingNumber: string,
  carrier: DispatchCarrierHint | undefined,
): ShopifyTrackingInfo {
  const number = trackingNumber.trim();
  const known =
    (carrier?.carrier === undefined ? undefined : CARRIERS[carrier.carrier]) ??
    (carrier?.platformType === undefined ? undefined : CARRIERS[carrier.platformType]);
  if (known !== undefined) {
    return { number, company: known.company, url: known.url(number) };
  }
  return {
    number,
    company: 'Other',
    url: `https://parcelsapp.com/en/tracking/${encodeURIComponent(number)}`,
  };
}
