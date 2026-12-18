/**
 * WooCommerce Tracking Note Mapper
 *
 * WooCommerce core has no order-level tracking field, so a dispatch's carrier
 * and tracking number travel as an order note (#4448). A customer note, so the
 * buyer gets it by email and sees it in their account. Pure.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/mappers
 */
import type { DispatchCarrierHint } from '@openlinker/core/orders';

/** Display name and tracking link per carrier (canonical carrier or own-contract platformType). */
const CARRIERS: Readonly<Record<string, { name: string; url: (n: string) => string }>> = {
  inpost: { name: 'InPost', url: (n) => `https://inpost.pl/sledzenie-przesylek?number=${encodeURIComponent(n)}` },
  dpd: { name: 'DPD', url: (n) => `https://tracktrace.dpd.com.pl/parcelDetails?typ=1&p1=${encodeURIComponent(n)}` },
  dhl: { name: 'DHL', url: (n) => `https://mojadhl.dhl.com.pl/?awb=${encodeURIComponent(n)}` },
  ups: { name: 'UPS', url: (n) => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}` },
  gls: { name: 'GLS', url: (n) => `https://gls-group.com/PL/pl/sledzenie-paczek?match=${encodeURIComponent(n)}` },
  fedex: { name: 'FedEx', url: (n) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}` },
  'poczta-polska': {
    name: 'Poczta Polska',
    url: (n) => `https://emonitoring.poczta-polska.pl/?numer=${encodeURIComponent(n)}`,
  },
  orlen: { name: 'ORLEN Paczka', url: (n) => `https://nadaj.orlenpaczka.pl/?numer=${encodeURIComponent(n)}` },
};

/**
 * The note text: carrier, number and, for a known carrier, its tracking link.
 * Kept free of prose so it reads the same in any shop language. A broker name
 * (Furgonetka) is never shown when the real carrier is known.
 */
export function buildWooCommerceTrackingNote(
  trackingNumber: string,
  carrier: DispatchCarrierHint | undefined,
): string {
  const number = trackingNumber.trim();
  const key = carrier?.carrier ?? carrier?.platformType;
  const known = key === undefined ? undefined : CARRIERS[key];
  const name = known?.name ?? key;
  return [name ? `${name}: ${number}` : number, known?.url(number)].filter(Boolean).join('\n');
}
