/**
 * DHL Courier Pickup Mapper (#831)
 *
 * Wire translation for "zamów kuriera" on DHL24 WebAPI v2: the window read
 * from `getPostalCodeServices`, the `bookCourier` body, and the order-id list
 * kept on the pickup ref. Pure functions, no transport.
 *
 * Element names follow the production WSDL (`https://dhl24.com.pl/webapi2?wsdl`),
 * which differs from the HTML docs on the response side: `bookCourier` answers
 * `bookCourierResult/item*` (docs: `orderId`), `cancelCourierBooking` answers
 * `cancelCourierBookingResult/item{id,result,error}` (docs: `shipments`).
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/mappers
 */
import type { BookPickupInput, PickupWindow } from '@openlinker/core/shipping';
import type { DhlItemList, DhlPostalCodeServices } from '../../domain/types/dhl-soap.types';
import { el, wrap } from '../http/dhl-xml';

/** `additionalInfo` is `string(50)` in the docs. */
const ADDITIONAL_INFO_MAX = 50;
/** Order ids never contain it, so one ref field can carry several of them. */
const ORDER_ID_SEPARATOR = ',';

const TIME = /^(\d{1,2}):(\d{2})/;

/**
 * DHL's standard-parcel pickup hours for one date as a window, or `null` when
 * DHL offers none (no service at the postcode, or too late to order today).
 * Neither the docs nor the WSDL define the time format, so `HH:MM` and
 * `HH:MM:SS` are both read and anything else means "no window".
 */
export function toPickupWindow(
  date: string,
  services: DhlPostalCodeServices | '' | undefined,
): PickupWindow | null {
  if (!services) {
    return null;
  }
  // Parcel hours only: empty ones mean no parcel pickup that day, and the
  // freight hours beside them would offer a window that does not exist.
  const from = toHhMm(services.exPickupFrom);
  const to = toHhMm(services.exPickupTo);
  return from && to && from < to ? { date, from, to } : null;
}

// A nil or empty element arrives from the XML parser as an object, not a string.
function toHhMm(raw: unknown): string | null {
  const match = typeof raw === 'string' ? TIME.exec(raw.trim()) : null;
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : null;
}

/**
 * `bookCourier` body for parcels DHL already holds. `shipmentIdList` makes
 * `shipmentOrderInfo` (shipper + piece counts) unnecessary, so no address is
 * sent: DHL collects from where those shipments were created. The OpenLinker
 * pickup id rides in `additionalInfo`, the only free field, which the courier
 * also sees.
 */
export function buildBookCourierBody(input: BookPickupInput, window: PickupWindow): string {
  return (
    el('pickupDate', window.date) +
    el('pickupTimeFrom', window.from) +
    el('pickupTimeTo', window.to) +
    el('additionalInfo', input.reference.slice(0, ADDITIONAL_INFO_MAX)) +
    wrap('shipmentIdList', input.providerShipmentIds.map((id) => el('item', id)).join(''))
  );
}

/** The order ids `bookCourier` returned; an empty result reads `''`. */
export function toOrderIds(result: DhlItemList<string> | '' | undefined): string[] {
  return typeof result === 'object' ? (result.item ?? []).filter((id) => id !== '') : [];
}

/** DHL may answer with several order ids; all of them are needed to cancel. */
export function joinOrderIds(ids: readonly string[]): string {
  return ids.join(ORDER_ID_SEPARATOR);
}

export function splitOrderIds(pickupId: string): string[] {
  return pickupId.split(ORDER_ID_SEPARATOR).filter((id) => id !== '');
}

export function buildCancelCourierBookingBody(orderIds: readonly string[]): string {
  return wrap('orders', orderIds.map((id) => el('item', id)).join(''));
}
