/**
 * InPost Von Halsky Incoming Order Mapper
 *
 * Turns an order into core's `IncomingOrder`.
 *
 * Addresses. One order can carry three: the buyer's, the delivery's and the
 * invoice's.
 *   - `shippingAddress` is the delivery address with the recipient's name and
 *     phone. For a locker order it is the address of the LOCKER, and the locker
 *     code is in `pickupPoint`.
 *   - `billingAddress` is always set. Core falls back to `shippingAddress`, so
 *     without it a sales document for a locker order would show the locker's
 *     address as the buyer's.
 *
 * `customerEmail` is the hashed `delivery.email`, unchanged, because InPost
 * links the parcel to the order by it.
 *
 * Lines. The price of a line is `offer.finalPrice`: what the buyer paid,
 * after the promotion and the price program ('Cenowy Sztos'). The InPost share
 * of the program discount is not on the order. The specification says that the
 * lines and the delivery then add up to `finalPrice`. No order with a program
 * has been seen on Stage, so `vonHalskyProgramInpostShare` lets the order
 * source name the share when they do not add up.
 *
 * Not set: a ship-by date (`expectedDeliveryDate` is the buyer's delivery date,
 * so a late order would look on time) and a tax rate (InPost reports none, so
 * the catalogue rate applies).
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import {
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  readSourceBuyerNote,
  readSourceBuyerTaxId,
  toCodToCollect,
  type IncomingOrder,
  type IncomingOrderAddress,
  type IncomingOrderItem,
  type OrderPickupPoint,
  type OrderShipping,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from '@openlinker/core/orders';

import { toVonHalskyMinorUnits } from '../../domain/policies/vonhalsky-json.policy';
import { isClosedVonHalskyOrderStatus } from '../../domain/policies/vonhalsky-order-cancel.policy';
import {
  VonHalskyDeliveryTypeValues,
  type VonHalskyAddress,
  type VonHalskyDeliveryType,
  type VonHalskyInvoiceRequest,
  type VonHalskyOrder,
  type VonHalskyOrderUnit,
} from '../../domain/types/vonhalsky-order.types';

/** InPost sells through this channel in Poland only. */
const HOME_COUNTRY = 'PL';
const CASH_ON_DELIVERY = 'CASH_ON_DELIVERY';

/** Core also reads a locker order from the word "Paczkomat", which matters when the order has no locker code. */
export const VONHALSKY_DELIVERY_NAMES: Readonly<Record<VonHalskyDeliveryType, string>> = {
  APM: 'Paczkomat InPost',
  COURIER: 'Kurier InPost',
};

interface PersonName {
  readonly firstName?: string;
  readonly lastName?: string;
}

export function toVonHalskyIncomingOrder(order: VonHalskyOrder): IncomingOrder {
  const items = groupUnits(order.units);
  const { amount: total, currency } = order.finalPrice;
  const payment = readPayment(order);
  const codToCollect =
    payment.paymentStatus === PAYMENT_STATUS.Cod ? toCodToCollect(total, currency) : undefined;
  const email = order.delivery?.email ?? order.customer?.email;
  const shippingAddress = toShippingAddress(order);
  const shipping = toShipping(order);
  const pickupPoint = toPickupPoint(order);

  return {
    externalOrderId: order.id,
    orderNumber: order.id,
    status: toOrderStatus(order.status),
    ...(email ? { customerEmail: email } : {}),
    items,
    totals: {
      subtotal: sumMinorUnits(order.units) / 100,
      tax: 0,
      shipping: order.delivery?.price?.amount ?? 0,
      total,
      currency,
      taxTreatment: 'inclusive',
    },
    ...(shippingAddress ? { shippingAddress } : {}),
    billingAddress: toBillingAddress(order),
    ...(shipping ? { shipping } : {}),
    ...(pickupPoint ? { pickupPoint } : {}),
    ...payment,
    ...(codToCollect ? { codToCollect } : {}),
    buyerWantsInvoice: order.invoice !== null,
    buyerNote:
      readSourceBuyerNote(order.comment) ??
      readSourceBuyerNote(order.delivery?.courierNote) ??
      null,
    placedAt: order.createdAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

/**
 * How far the lines and the delivery are from the order total, in the order's
 * currency. A sales document needs 0.
 */
export function vonHalskyTotalDifference(order: VonHalskyOrder): number {
  const parts =
    sumMinorUnits(order.units) + toVonHalskyMinorUnits(order.delivery?.price?.amount ?? 0);
  return (toVonHalskyMinorUnits(order.finalPrice.amount) - parts) / 100;
}

/**
 * The InPost share of the price program discount on all units, in the order's
 * currency. Null when no unit carries a split. A share in another currency is
 * left out.
 */
export function vonHalskyProgramInpostShare(order: VonHalskyOrder): number | null {
  const shares = order.units.flatMap((unit) => {
    const share = unit.program?.split?.inpostShare;
    return share?.currency === order.finalPrice.currency ? [toVonHalskyMinorUnits(share.amount)] : [];
  });
  return shares.length === 0 ? null : shares.reduce((sum, share) => sum + share, 0) / 100;
}

function sumMinorUnits(units: readonly VonHalskyOrderUnit[]): number {
  return units.reduce((sum, unit) => sum + toVonHalskyMinorUnits(unit.price.amount), 0);
}

function toOrderStatus(status: string): OrderStatus {
  if (status === 'ACCEPTED') {
    return 'processing';
  }
  return isClosedVonHalskyOrderStatus(status) ? 'cancelled' : 'pending';
}

/**
 * Equal units become one line. The line id is built from the offer and the
 * price, because InPost sends none, so it is the same on every read.
 */
function groupUnits(units: readonly VonHalskyOrderUnit[]): IncomingOrderItem[] {
  const lines = new Map<string, IncomingOrderItem>();
  for (const unit of units) {
    const id = `${unit.offerId}:${toVonHalskyMinorUnits(unit.price.amount)}`;
    const line = lines.get(id);
    if (line === undefined) {
      lines.set(id, {
        id,
        productRef: { type: 'offer', externalId: unit.offerId },
        quantity: 1,
        price: unit.price.amount,
        // The offer's own `sku` can belong to another seller (see the offer mapper).
        ...(unit.externalId === null ? {} : { sku: unit.externalId }),
        ...(unit.name === null ? {} : { name: unit.name }),
      });
    } else {
      line.quantity += 1;
    }
  }
  return [...lines.values()];
}

/**
 * The payment that was made decides, not `selectedPaymentType`: a buyer can
 * pick BLIK and then pay by link. An order without a payment falls back to the
 * selected type for cash on delivery only, because a label without the amount
 * would leave that money uncollected.
 */
function readPayment(
  order: VonHalskyOrder,
): Pick<IncomingOrder, 'paymentMethod' | 'paymentStatus' | 'sourcePaymentMethod'> {
  const types = order.paymentTypes;
  const onDelivery =
    types.includes(CASH_ON_DELIVERY) ||
    (types.length === 0 && order.selectedPaymentType === CASH_ON_DELIVERY);
  const type = onDelivery ? CASH_ON_DELIVERY : types.find((candidate) => candidate !== 'UNKNOWN');

  let paymentMethod: PaymentMethod = PAYMENT_METHOD.Unknown;
  if (type !== undefined) {
    paymentMethod = onDelivery ? PAYMENT_METHOD.CashOnDelivery : PAYMENT_METHOD.Online;
  }

  let paymentStatus: PaymentStatus | undefined;
  if (order.status === 'ACCEPTED' && (onDelivery || types.length > 0)) {
    paymentStatus = onDelivery ? PAYMENT_STATUS.Cod : PAYMENT_STATUS.Paid;
  } else if (order.status === 'CREATED') {
    paymentStatus = PAYMENT_STATUS.Awaiting;
  }
  return {
    paymentMethod,
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(type === undefined ? {} : { sourcePaymentMethod: type }),
  };
}

function isLockerOrder({ delivery }: VonHalskyOrder): boolean {
  return delivery?.type === 'APM' || (delivery?.point ?? null) !== null;
}

function toShipping(order: VonHalskyOrder): OrderShipping | undefined {
  const type = VonHalskyDeliveryTypeValues.find((known) => known === order.delivery?.type);
  return type === undefined
    ? undefined
    : { methodId: type, methodName: VONHALSKY_DELIVERY_NAMES[type] };
}

function toPickupPoint({ delivery }: VonHalskyOrder): OrderPickupPoint | undefined {
  if (!delivery?.point) {
    return undefined;
  }
  const { address } = delivery;
  const place = [address?.postCode, address?.city].filter(Boolean).join(' ');
  const description = [address ? toStreetLine(address) : '', place].filter(Boolean).join(', ');
  return { id: delivery.point, ...(description ? { description } : {}), pointType: 'apm' };
}

/**
 * Undefined only when InPost sent neither an address nor a locker, which is an
 * order that it did not accept yet.
 */
function toShippingAddress(order: VonHalskyOrder): IncomingOrderAddress | undefined {
  const { delivery, customer } = order;
  const locker = isLockerOrder(order);
  const address = delivery?.address ?? (locker ? null : (customer?.address ?? null));
  if (address === null && !locker) {
    return undefined;
  }
  const phone = delivery?.phone ?? customer?.phone;
  return {
    ...(delivery?.name ? splitName(delivery.name) : toPersonName(customer)),
    ...toAddressLines(address),
    ...(phone ? { phone } : {}),
  };
}

function toBillingAddress({ customer, invoice }: VonHalskyOrder): IncomingOrderAddress {
  const named = invoice?.companyName || invoice?.firstName || invoice?.lastName;
  const taxId = readSourceBuyerTaxId(invoice === null ? null : joinTaxId(invoice));
  return {
    ...toPersonName(named ? invoice : customer),
    ...(invoice?.companyName ? { company: invoice.companyName } : {}),
    ...toAddressLines(invoice?.address ?? customer?.address ?? null),
    ...(customer?.phone ? { phone: customer.phone } : {}),
    ...(taxId === undefined ? {} : { taxId }),
  };
}

/**
 * `PL` is left out, also when the buyer typed it into the number: a Polish
 * number is read by its ten digits, and KSeF refuses a prefixed one that comes
 * without a scheme.
 */
function joinTaxId({ taxId, taxIdPrefix }: VonHalskyInvoiceRequest): string | null {
  const prefix = taxIdPrefix?.toUpperCase() ?? '';
  if (taxId === null || prefix === '' || prefix === HOME_COUNTRY) {
    return taxId?.replace(/^\s*PL[\s-]*(?=\d{10}\s*$)/i, '') ?? null;
  }
  return taxId.toUpperCase().startsWith(prefix) ? taxId : `${prefix}${taxId}`;
}

function toPersonName(
  person: { readonly firstName: string | null; readonly lastName: string | null } | null,
): PersonName {
  return {
    ...(person?.firstName ? { firstName: person.firstName } : {}),
    ...(person?.lastName ? { lastName: person.lastName } : {}),
  };
}

/** InPost sends one name. The last word is taken as the last name. */
function splitName(name: string): PersonName {
  const cut = name.lastIndexOf(' ');
  return cut === -1
    ? { lastName: name }
    : { firstName: name.slice(0, cut).trim(), lastName: name.slice(cut + 1) };
}

/** The flat stays on the street line: an automatic courier label carries that line only. */
function toStreetLine({ street, building, flat }: VonHalskyAddress): string {
  const number = [building, flat].filter(Boolean).join('/');
  return [street, number].filter(Boolean).join(' ');
}

function toAddressLines(
  address: VonHalskyAddress | null,
): Pick<IncomingOrderAddress, 'address1' | 'city' | 'postalCode' | 'country' | 'state'> {
  return {
    address1: address ? toStreetLine(address) : '',
    city: address?.city ?? '',
    postalCode: address?.postCode ?? '',
    country: address?.countryCode ?? HOME_COUNTRY,
    ...(address?.state ? { state: address.state } : {}),
  };
}
