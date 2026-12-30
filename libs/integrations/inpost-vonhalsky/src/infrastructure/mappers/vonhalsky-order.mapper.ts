/**
 * InPost Von Halsky Order Mapper
 *
 * Reads one order answer. A list row and a single read have the same shape. An
 * order that has no id, status, time, price or line cannot be ingested, so it
 * throws. Everything else is optional: buyer data exists only after InPost
 * accepted the order.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  readJsonInstant,
  readJsonMoney,
  readJsonObject,
  readJsonText,
} from '../../domain/policies/vonhalsky-json.policy';
import type {
  VonHalskyAddress,
  VonHalskyCustomer,
  VonHalskyDelivery,
  VonHalskyInvoiceRequest,
  VonHalskyOrder,
  VonHalskyOrderUnit,
} from '../../domain/types/vonhalsky-order.types';

/** What the feed needs from a list row. */
export interface VonHalskyOrderHead {
  readonly id: string;
  readonly status: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function required<T>(value: T | null, what: string): T {
  if (value === null) {
    throw new VonHalskyUnreadableAnswerException(`an order has no ${what}`);
  }
  return value;
}

export function readVonHalskyOrderHead(answer: unknown): VonHalskyOrderHead {
  const source = readJsonObject(answer);
  const createdAt = readJsonInstant(source?.createdAt);
  const updatedAt = readJsonInstant(source?.updatedAt);
  const time = required(updatedAt ?? createdAt, 'usable date');
  return {
    id: required(readJsonText(source?.id), 'id'),
    status: required(readJsonText(source?.status), 'status'),
    createdAt: createdAt ?? time,
    updatedAt: time,
  };
}

export function readVonHalskyOrder(answer: unknown): VonHalskyOrder {
  const head = readVonHalskyOrderHead(answer);
  const source = required(readJsonObject(answer), 'content');
  const payment = readJsonObject(source.paymentDetails);
  const units = Array.isArray(source.orderLines) ? source.orderLines.map(readUnit) : [];
  if (units.length === 0) {
    throw new VonHalskyUnreadableAnswerException('an order has no lines');
  }
  const delivery = readDelivery(source.delivery);
  const finalPrice = required(readJsonMoney(source.finalPrice), 'final price');
  // The amounts are added up later, so they must be in one currency.
  for (const price of [...units.map((unit) => unit.price), delivery?.price]) {
    if (price && price.currency !== finalPrice.currency) {
      throw new VonHalskyUnreadableAnswerException(
        `the order ${head.id} has prices in ${finalPrice.currency} and ${price.currency}`,
      );
    }
  }
  return {
    ...head,
    customer: readCustomer(source.customer),
    delivery,
    invoice: readInvoice(source.invoice),
    units,
    finalPrice,
    paymentTypes: readPaymentTypes(payment?.payments),
    selectedPaymentType: readJsonText(payment?.selectedPaymentType),
    comment: readJsonText(source.comment),
  };
}

function readUnit(line: unknown): VonHalskyOrderUnit {
  const offer = readJsonObject(readJsonObject(line)?.offer);
  return {
    offerId: required(readJsonText(offer?.offerId), 'offer id on a line'),
    externalId: readJsonText(offer?.externalId),
    name: readJsonText(readJsonObject(offer?.product)?.name),
    price: required(readJsonMoney(offer?.finalPrice), 'price on a line'),
  };
}

function readCustomer(value: unknown): VonHalskyCustomer | null {
  const source = readJsonObject(value);
  return source === null
    ? null
    : {
        firstName: readJsonText(source.firstName),
        lastName: readJsonText(source.lastName),
        email: readEmail(source.email),
        phone: readPhone(source.phoneNumber),
        address: readAddress(source.address),
      };
}

function readDelivery(value: unknown): VonHalskyDelivery | null {
  const source = readJsonObject(value);
  return source === null
    ? null
    : {
        type: readJsonText(source.deliveryType),
        point: readJsonText(source.deliveryPoint),
        name: readJsonText(source.name),
        email: readEmail(source.email),
        phone: readPhone(source.phoneNumber),
        address: readAddress(source.address),
        price: readJsonMoney(source.price),
        courierNote: readJsonText(source.courierNote),
      };
}

function readInvoice(value: unknown): VonHalskyInvoiceRequest | null {
  const source = readJsonObject(value);
  return source === null
    ? null
    : {
        companyName: readJsonText(source.companyName),
        firstName: readJsonText(source.firstName),
        lastName: readJsonText(source.lastName),
        taxIdPrefix: readJsonText(source.taxIdPrefix),
        taxId: readJsonText(source.taxId),
        address: readAddress(source.address),
      };
}

/** Not trimmed: InPost links the parcel by the exact text. */
function readEmail(value: unknown): string | null {
  return readJsonText(value) === null ? null : (value as string);
}

/** Stage sends `+48123456789`. InPost's documents also show `{ countryPrefix, number }`. */
function readPhone(value: unknown): string | null {
  const source = readJsonObject(value);
  if (source === null) {
    return readJsonText(value);
  }
  const number = readPhonePart(source.number);
  const prefix = readPhonePart(source.countryPrefix);
  if (number === null || prefix === null || number.startsWith('+')) {
    return number;
  }
  return `${prefix.startsWith('+') ? prefix : `+${prefix}`}${number}`;
}

function readPhonePart(value: unknown): string | null {
  return readJsonText(typeof value === 'number' ? String(value) : value);
}

function readAddress(value: unknown): VonHalskyAddress | null {
  const source = readJsonObject(value);
  const street = readJsonText(source?.street);
  const city = readJsonText(source?.city);
  const postCode = readJsonText(source?.postCode);
  if (source === null || (street === null && city === null && postCode === null)) {
    return null;
  }
  return {
    street,
    building: readJsonText(source.building),
    flat: readJsonText(source.flat),
    city,
    postCode,
    state: readJsonText(source.state),
    countryCode: readJsonText(source.countryCode),
  };
}

function readPaymentTypes(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((payment: unknown) => readJsonText(readJsonObject(payment)?.paymentType) ?? [])
    : [];
}
