/**
 * Erli payment method (#3774)
 *
 * An Erli order names its payment only by id (`order.payment.id`); HOW the buyer
 * paid lives on the payment record, `GET /payments/operations/{id}?type=payment`,
 * as PayU's `methodCode` (swagger `Payment.methodCode`, the enum copied in
 * `docs/architecture/adrs/erli-sandbox-swagger.json`). That code is the
 * identifier this source reports and an operator maps.
 *
 * Only codes whose meaning Erli itself states are classified: pay-by-link bank
 * transfers, BLIK, card and wallets are settled online; `PAYU.b` is "Przelew
 * tradycyjny", a bank transfer. Instalments (`PAYU.ai*`, `PAYU.ppf`), pay-later
 * products (`PAYU.dp*`) and `other` are left `unknown` for the operator to
 * decide, as is any code Erli adds later.
 *
 * @module libs/integrations/erli/src/infrastructure/adapters
 */
import { PAYMENT_METHOD, type PaymentMethod } from '@openlinker/core/orders';

/** The slice of Erli's `Payment` record this adapter reads. */
export interface ErliPaymentRecord {
  readonly id?: number;
  readonly methodCode?: string;
  readonly methodName?: string;
}

const ONLINE_METHOD_CODES: ReadonlySet<string> = new Set([
  // Pay-by-link bank transfers
  'PAYU.p',
  'PAYU.m',
  'PAYU.g',
  'PAYU.w',
  'PAYU.o',
  'PAYU.os',
  'PAYU.wm',
  'PAYU.ab',
  'PAYU.i',
  'PAYU.l',
  'PAYU.wc',
  'PAYU.ib',
  'PAYU.bo',
  'PAYU.ps',
  'PAYU.bn',
  'PAYU.bnx',
  'PAYU.gbx',
  'PAYU.nlx',
  'PAYU.bs',
  'PAYU.plsb',
  'PAYU.nstb',
  'PAYU.wys',
  'PAYU.ms',
  'PAYU.gs',
  'PAYU.pks',
  'PAYU.abs',
  'PAYU.wms',
  'PAYU.ws',
  'PAYU.is',
  'PAYU.as',
  // BLIK, card, wallets
  'PAYU.blik',
  'PAYU.c',
  'PAYU.ap',
  'PAYU.jp',
  'PAYU.ma',
]);

/** What Erli itself says a `methodCode` means; `unknown` for the rest. */
export function classifyErliPaymentMethodCode(methodCode: string): PaymentMethod {
  const code = methodCode.trim();
  if (code === 'PAYU.b') {
    return PAYMENT_METHOD.BankTransfer;
  }
  return ONLINE_METHOD_CODES.has(code) ? PAYMENT_METHOD.Online : PAYMENT_METHOD.Unknown;
}

/** Path of one payment record (the non-deprecated read, swagger 2025-10-23). */
export function erliPaymentPath(paymentId: number): string {
  return `/payments/operations/${encodeURIComponent(String(paymentId))}`;
}
