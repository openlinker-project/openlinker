/**
 * InPost Von Halsky Refund Limit
 *
 * What is checked before any call that pays a buyer: the amount itself, and
 * whether the order still has that much money to give back.
 *
 * InPost says that it checks the sum itself, but nobody proved that. A refund
 * that the seller made in the Merchant Portal is not in OpenLinker's own sum, so
 * the refunds are read from InPost.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import { toVonHalskyMinorUnits } from '../../domain/policies/vonhalsky-json.policy';
import type { VonHalskyMoney } from '../../domain/types/vonhalsky-order.types';
import { vonHalskyOrganizationPath, type IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import { readVonHalskyOrder } from '../mappers/vonhalsky-order.mapper';
import type { VonHalskyRefundReader } from './vonhalsky-refund-reader';

const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

/** Null for an amount that InPost would round, or that is not above zero. */
export function readVonHalskyRefundAmount(value: {
  readonly amount: string;
  readonly currency: string;
}): VonHalskyMoney | null {
  const amount = AMOUNT_PATTERN.test(value.amount) ? Number(value.amount) : 0;
  return amount > 0 ? { amount, currency: value.currency.toUpperCase() } : null;
}

export function formatVonHalskyMinorUnits(minorUnits: number): string {
  return (minorUnits / 100).toFixed(2);
}

/** What to tell the operator, or null when the order has enough left. Throws when InPost cannot be read. */
export async function findVonHalskyOverpayment(
  organizationId: string,
  client: IVonHalskyHttpClient,
  refunds: VonHalskyRefundReader,
  orderId: string,
  amount: VonHalskyMoney,
): Promise<string | null> {
  const [order, held] = await Promise.all([
    client
      .get(vonHalskyOrganizationPath(organizationId, `/orders/${encodeURIComponent(orderId)}`))
      .then(readVonHalskyOrder),
    refunds.listOrderRefunds(orderId),
  ]);
  const { amount: paid, currency } = order.finalPrice;
  if (amount.currency !== currency) {
    return `The refund is in ${amount.currency}, but the order is in ${currency}. Nothing was sent`;
  }
  let returned = 0;
  for (const refund of held) {
    if (refund.paymentStatus === 'DECLINED' || refund.caseStatus === 'REJECTED') {
      continue;
    }
    if (refund.amount === null || refund.amount.currency !== currency) {
      return (
        `InPost already holds the refund ${refund.id} for this order, and its amount cannot be ` +
        'read. Check it in the Merchant Portal. Nothing was sent'
      );
    }
    returned += toVonHalskyMinorUnits(refund.amount.amount);
  }
  const left = toVonHalskyMinorUnits(paid) - returned;
  return toVonHalskyMinorUnits(amount.amount) > left
    ? `InPost already holds refunds of ${formatVonHalskyMinorUnits(returned)} ${currency} for this ` +
        `order, so at most ${formatVonHalskyMinorUnits(Math.max(left, 0))} ${currency} can go back. ` +
        'Nothing was sent'
    : null;
}
