/**
 * InPost Von Halsky Order Types
 *
 * The parts of an order and of a refund that this plugin reads, after the
 * checks in the order and refund readers.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

/** The order statuses that InPost documents. */
export const VonHalskyOrderStatusValues = [
  'CREATED',
  'ACCEPTED',
  'REFUSED',
  'REJECTED',
  'CANCELED',
  'UNKNOWN',
] as const;
export type VonHalskyOrderStatus = (typeof VonHalskyOrderStatusValues)[number];

/** The order will not be fulfilled. */
export const VonHalskyClosedOrderStatusValues = ['REFUSED', 'REJECTED', 'CANCELED'] as const;

/** `UNKNOWN` is left out: it names no method that an operator could map. */
export const VonHalskyPaymentTypeValues = [
  'CARD',
  'CARD_TOKEN',
  'GOOGLE_PAY',
  'APPLE_PAY',
  'BLIK_CODE',
  'BLIK_TOKEN',
  'PAY_BY_LINK',
  'SHOPPING_LIMIT',
  'DEFERRED_PAYMENT',
  'CASH_ON_DELIVERY',
] as const;

/** `APM` is a parcel locker. */
export const VonHalskyDeliveryTypeValues = ['APM', 'COURIER'] as const;
export type VonHalskyDeliveryType = (typeof VonHalskyDeliveryTypeValues)[number];

export interface VonHalskyMoney {
  readonly amount: number;
  readonly currency: string;
}

export interface VonHalskyAddress {
  readonly street: string | null;
  readonly building: string | null;
  readonly flat: string | null;
  readonly city: string | null;
  readonly postCode: string | null;
  readonly state: string | null;
  readonly countryCode: string | null;
}

export interface VonHalskyCustomer {
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly address: VonHalskyAddress | null;
}

export interface VonHalskyDelivery {
  /** Verbatim. */
  readonly type: string | null;
  /** The locker code. */
  readonly point: string | null;
  readonly name: string | null;
  /** Hashed by InPost, and new for every order. InPost links the parcel by it, so it is never changed. */
  readonly email: string | null;
  readonly phone: string | null;
  readonly address: VonHalskyAddress | null;
  readonly price: VonHalskyMoney | null;
  readonly courierNote: string | null;
}

/** Present only when the buyer asked for an invoice. */
export interface VonHalskyInvoiceRequest {
  readonly companyName: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly taxIdPrefix: string | null;
  readonly taxId: string | null;
  readonly address: VonHalskyAddress | null;
}

/** How the price program split its discount between InPost and the seller, for one unit. */
export interface VonHalskyDiscountSplit {
  readonly total: VonHalskyMoney;
  readonly inpostShare: VonHalskyMoney;
  readonly merchantShare: VonHalskyMoney;
}

/** The price program ('Cenowy Sztos') on one unit. */
export interface VonHalskyProgramPrice {
  readonly price: VonHalskyMoney;
  readonly discount: VonHalskyMoney;
  /** Null when InPost sent no split, or one that cannot be read. */
  readonly split: VonHalskyDiscountSplit | null;
}

/** One unit. InPost sends two units of an offer as two equal lines, without a line id. */
export interface VonHalskyOrderUnit {
  readonly offerId: string;
  /** The seller's own reference on the offer. */
  readonly externalId: string | null;
  readonly name: string | null;
  /** What the buyer paid for the unit, after the promotion and the price program. */
  readonly price: VonHalskyMoney;
  /** The price without discounts. Null when InPost sent none. */
  readonly basePrice: VonHalskyMoney | null;
  /** The price after the promotion. Null when no promotion applies. */
  readonly promotionPrice: VonHalskyMoney | null;
  /** Null when no price program applies, or when it cannot be read. */
  readonly program: VonHalskyProgramPrice | null;
}

export interface VonHalskyOrder {
  readonly id: string;
  /** Verbatim. InPost can add a status that this plugin does not know. */
  readonly status: string;
  readonly createdAt: string;
  /** `createdAt` when InPost sent no `updatedAt`. */
  readonly updatedAt: string;
  readonly customer: VonHalskyCustomer | null;
  readonly delivery: VonHalskyDelivery | null;
  readonly invoice: VonHalskyInvoiceRequest | null;
  readonly units: readonly VonHalskyOrderUnit[];
  /** The whole order, delivery included. */
  readonly finalPrice: VonHalskyMoney;
  readonly paymentTypes: readonly string[];
  readonly selectedPaymentType: string | null;
  readonly comment: string | null;
}

/** `REFUNDED` is the only value that proves that the buyer got the money. */
export const VonHalskyRefundPaymentStatusValues = [
  'NEW',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
  'DECLINED',
] as const;
export type VonHalskyRefundPaymentStatus = (typeof VonHalskyRefundPaymentStatusValues)[number];

export interface VonHalskyRefund {
  readonly id: string;
  readonly orderId: string;
  /** The status of the case, verbatim. It says nothing about the money. */
  readonly caseStatus: string | null;
  readonly paymentStatus: VonHalskyRefundPaymentStatus | null;
  readonly amount: VonHalskyMoney | null;
  /** ISO instants. */
  readonly submittedAt: string | null;
  readonly updatedAt: string | null;
}
