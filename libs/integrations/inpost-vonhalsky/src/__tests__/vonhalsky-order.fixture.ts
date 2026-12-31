/**
 * InPost Von Halsky Order Fixtures
 *
 * Orders and refunds in the shape that InPost Stage returned (#4658). Every
 * person, address, email, phone and tax id is invented.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { ORGANIZATION_ID } from './vonhalsky-test.helper';

type Json = Record<string, unknown>;

export const OFFER_ID = '7d0f3f52-6c0e-4a0b-9f0b-0d2f8f1f0001';
export const HASHED_EMAIL = 'Qk3v9TzLw81.XyZ@market.inpostpay.pl';

export const pln = (amount: number): Json => ({ amount, currency: 'PLN' });

export const BUYER_ADDRESS: Json = {
  street: 'Lipowa',
  building: '12',
  flat: '5',
  city: 'Poznań',
  postCode: '60-101',
  state: null,
  countryCode: 'PL',
};

export const LOCKER_ADDRESS: Json = {
  street: 'Magazynowa',
  building: '3',
  flat: null,
  city: 'Luboń',
  postCode: '62-030',
  state: null,
  countryCode: 'PL',
};

export const COURIER_ADDRESS: Json = {
  street: 'Polna',
  building: '7A',
  flat: '14',
  city: 'Gniezno',
  postCode: '62-200',
  state: null,
  countryCode: 'PL',
};

export const INVOICE_ADDRESS: Json = {
  street: 'Biurowa',
  building: '100',
  flat: null,
  city: 'Warszawa',
  postCode: '00-950',
  state: null,
  countryCode: 'PL',
};

export function unitLine(price = 49.99, offer: Json = {}): Json {
  return {
    offer: {
      offerId: OFFER_ID,
      externalId: 'SHOE-42',
      product: {
        productId: 'p-1',
        name: 'Buty testowe 42',
        ean: '5904959447006',
        sku: 'CARD-OWNER-SKU',
      },
      price: pln(price),
      finalPrice: pln(price),
      basePrice: pln(price),
      promotionPrice: null,
      programPrice: null,
      ...offer,
    },
  };
}

/**
 * One unit on a price program ('Cenowy Sztos'), shaped as `OrderOfferInfo` and
 * `OrderOfferInfoProgramPrice` in OpenAPI 1.7.12: base 59.99, promotion 49.99,
 * program discount 10.00 (InPost 6.00, the seller 4.00), final 39.99.
 */
export function programLine(offer: Json = {}): Json {
  return unitLine(39.99, {
    basePrice: pln(59.99),
    promotionPrice: pln(49.99),
    programPrice: {
      price: pln(39.99),
      discount: pln(10),
      discountSplit: {
        totalDiscount: pln(10),
        inpostShare: pln(6),
        merchantShare: pln(4),
      },
    },
    ...offer,
  });
}

function order(overrides: Json): Json {
  return {
    id: 'VH-1001',
    organizationId: ORGANIZATION_ID,
    createdAt: '2026-12-29T09:00:00.120Z',
    updatedAt: '2026-12-29T09:00:07.480Z',
    status: 'ACCEPTED',
    customer: {
      email: HASHED_EMAIL,
      firstName: 'Anna',
      lastName: 'Testowa',
      phoneNumber: '+48500100200',
      address: BUYER_ADDRESS,
    },
    invoice: null,
    comment: null,
    promotionPrice: null,
    paymentDetails: {
      selectedPaymentType: 'BLIK_CODE',
      payments: [
        { paymentId: 'pay-1', paymentType: 'BLIK_CODE', paymentDate: '2026-12-29T09:00:05.000Z' },
      ],
    },
    ...overrides,
  };
}

/** One unit to a parcel locker. InPost sends the address of the locker. */
export function lockerOrder(overrides: Json = {}): Json {
  return order({
    delivery: {
      deliveryType: 'APM',
      deliveryPoint: 'LUB01M',
      name: '',
      email: HASHED_EMAIL,
      phoneNumber: '+48500100201',
      address: LOCKER_ADDRESS,
      price: pln(9.99),
      parcels: [],
      expectedDeliveryDate: '2026-12-31T18:00:00.000Z',
      courierNote: null,
    },
    orderLines: [unitLine()],
    basePrice: pln(49.99),
    finalPrice: pln(59.98),
    ...overrides,
  });
}

/** Two units by courier, to another person at another address, with free delivery and a note. */
export function courierOrder(overrides: Json = {}): Json {
  return order({
    id: 'VH-1002',
    delivery: {
      deliveryType: 'COURIER',
      deliveryPoint: null,
      name: 'Jan Maria Odbiorca',
      email: HASHED_EMAIL,
      phoneNumber: '+48500100202',
      address: COURIER_ADDRESS,
      price: pln(0),
      parcels: [],
      expectedDeliveryDate: '2026-12-31T18:00:00.000Z',
      courierNote: 'Domofon nie działa',
    },
    orderLines: [unitLine(), unitLine()],
    basePrice: pln(99.98),
    finalPrice: pln(99.98),
    ...overrides,
  });
}

export const COMPANY_INVOICE: Json = {
  email: 'faktury@firma.example',
  legalForm: 'COMPANY',
  companyName: 'Firma Testowa sp. z o.o.',
  firstName: null,
  lastName: null,
  taxIdPrefix: null,
  taxId: '5260001246',
  address: INVOICE_ADDRESS,
};

/** A courier order of a buyer who asked for a company invoice. */
export function invoiceOrder(invoice: Json = {}): Json {
  return courierOrder({ id: 'VH-1003', invoice: { ...COMPANY_INVOICE, ...invoice } });
}

/** The answer to a full refund of an order. The case is `ACCEPTED` before the money moves. */
export function refundRow(overrides: Json = {}): Json {
  return {
    id: '423e4567-e89b-42d3-a456-426614174003',
    submissionId: '423e4567-e89b-42d3-a456-426614174001',
    displayId: 'RF-1',
    dateSubmitted: '2026-12-29T10:00:00.000Z',
    decisionDueDate: null,
    status: 'ACCEPTED',
    updatedAt: '2026-12-29T10:00:10.000Z',
    orderId: 'VH-1001',
    refundAmount: pln(59.98),
    refundPaymentStatus: 'REFUNDED',
    refundSource: 'INDEPENDENT',
    source: 'MERCHANT',
    ...overrides,
  };
}
