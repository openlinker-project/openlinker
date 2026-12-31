/**
 * InPost Von Halsky Return Mapper
 *
 * Reads a return, from a list or from its detail, and turns it into core's
 * `IncomingReturn`.
 *
 * Status: InPost keeps `ACCEPTED` from the moment of the decision, also while
 * the payment runs or after it was declined. So the stored status joins both of
 * InPost's words, for example `ACCEPTED/DECLINED`. This keeps an accepted return
 * in the re-read until the money moved, and takes it out afterwards.
 *
 * Reason: InPost sends an id and a text, and only in the lists.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import type { IncomingReturn, IncomingReturnLine } from '@openlinker/core/returns';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  readJsonInstant,
  readJsonMoney,
  readJsonObject,
  readJsonText,
  toVonHalskyMinorUnits,
} from '../../domain/policies/vonhalsky-json.policy';
import type {
  VonHalskyReturn,
  VonHalskyReturnedProduct,
} from '../../domain/types/vonhalsky-return.types';

/** The stored statuses after which InPost changes nothing more. */
export const VONHALSKY_FINISHED_RETURN_STATUSES = ['REJECTED', 'ACCEPTED/REFUNDED'] as const;

export function readVonHalskyReturn(answer: unknown): VonHalskyReturn {
  const source = readJsonObject(answer);
  const id = readJsonText(source?.id);
  const status = readJsonText(source?.status);
  if (id === null || status === null) {
    throw new VonHalskyUnreadableAnswerException('a return has no id or no status');
  }
  const reason = readJsonObject(source?.returnReason);
  const lines = Array.isArray(source?.orderLines) ? (source.orderLines as unknown[]) : [];
  return {
    id,
    orderId: readJsonText(source?.orderId),
    displayId: readJsonText(source?.displayId),
    status,
    createdAt: readJsonInstant(source?.createdAt),
    description: readJsonText(source?.description),
    reasonId: readJsonText(reason?.id),
    reasonText: readJsonText(reason?.text),
    products: lines.map(readVonHalskyReturnedProduct),
    trackingNumber: readJsonText(source?.trackingNumber),
    originalTrackingNumber: readJsonText(source?.originalTrackingNumber),
    returnMethod: readJsonText(source?.returnMethod),
    deliveredAt: readJsonInstant(source?.deliveredAt),
    expiresAt: readJsonInstant(source?.expiresAt),
    refundId: readJsonText(source?.refundId),
    refundPaymentStatus: readJsonText(source?.refundPaymentStatus),
    refundAmount: readJsonMoney(source?.refundAmount),
  };
}

export function readVonHalskyReturnedProduct(row: unknown): VonHalskyReturnedProduct {
  const offer = readJsonObject(readJsonObject(row)?.offer);
  const product = readJsonObject(offer?.product);
  const quantity = product?.quantity;
  return {
    offerId: readJsonText(offer?.offerId),
    name: readJsonText(product?.name),
    // An order line of InPost is one unit, and the quantity is optional here.
    quantity:
      typeof quantity === 'number' && Number.isInteger(quantity) && quantity > 0 ? quantity : 1,
    price: readJsonMoney(offer?.price),
    reason: readJsonText(product?.returnReason),
  };
}

export function toVonHalskyRawReturnStatus(
  state: Pick<VonHalskyReturn, 'status' | 'refundPaymentStatus'>,
): string {
  return state.refundPaymentStatus === null
    ? state.status
    : `${state.status}/${state.refundPaymentStatus}`;
}

/**
 * @param detail the return itself, with its refund.
 * @param listed the same return from a list, or null when the list did not hold it.
 * @param refundedAt when InPost paid the refund out, or null.
 */
export function toVonHalskyIncomingReturn(
  detail: VonHalskyReturn,
  listed: VonHalskyReturn | null,
  refundedAt: string | null,
): IncomingReturn {
  const rawStatus = toVonHalskyRawReturnStatus(detail);
  return {
    externalReturnId: detail.id,
    externalOrderId: detail.orderId,
    ...(detail.displayId === null ? {} : { referenceNumber: detail.displayId }),
    rawStatus,
    createdAt: detail.createdAt ?? '',
    isTerminalAtSource: (VONHALSKY_FINISHED_RETURN_STATUSES as readonly string[]).includes(rawStatus),
    ...(detail.status === 'REJECTED' ? { isDeclinedAtSource: true } : {}),
    ...(refundedAt === null ? {} : { settledAtSource: { state: 'refunded', at: refundedAt } }),
    lines: toVonHalskyReturnLines(
      listed !== null && listed.products.length > 0 ? listed.products : detail.products,
      {
        reasonId: listed?.reasonId ?? null,
        reasonText: listed?.reasonText ?? null,
        comment: listed?.description ?? detail.description,
      },
    ),
    raw: toRaw(detail),
  };
}

/** What the buyer said about the whole return. */
export interface VonHalskyReturnWords {
  readonly reasonId: string | null;
  readonly reasonText: string | null;
  readonly comment: string | null;
}

/**
 * Equal units become one line. The lines are sorted, because core knows a line
 * by its position and InPost promises no order.
 */
export function toVonHalskyReturnLines(
  products: readonly VonHalskyReturnedProduct[],
  words: VonHalskyReturnWords,
): IncomingReturnLine[] {
  const headerReason = words.reasonText ?? words.reasonId;
  const lines = new Map<string, IncomingReturnLine>();
  for (const product of products) {
    const price = product.price === null ? '' : toVonHalskyMinorUnits(product.price.amount);
    const key = `${product.offerId ?? product.name ?? ''}:${price}`;
    const known = lines.get(key);
    if (known !== undefined) {
      known.quantity += product.quantity;
      continue;
    }
    const reason = product.reason ?? headerReason;
    const reasonId = product.reason === null ? words.reasonId : null;
    lines.set(key, {
      ...(product.offerId === null ? {} : { offerId: product.offerId }),
      ...(product.name === null ? {} : { name: product.name }),
      quantity: product.quantity,
      ...(product.price === null ? {} : { unitPrice: product.price.amount }),
      ...(reason === null ? {} : { reasonRaw: reason, reasonLabel: reason }),
      ...(reasonId === null ? {} : { reasonCode: reasonId }),
      ...(words.comment === null ? {} : { buyerComment: words.comment }),
    });
  }
  return [...lines.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, line]) => line);
}

/** No buyer data. The parcel numbers are what a scan of the return label is matched with. */
function toRaw(detail: VonHalskyReturn): Record<string, unknown> {
  return {
    displayId: detail.displayId,
    status: detail.status,
    returnMethod: detail.returnMethod,
    trackingNumber: detail.trackingNumber,
    originalTrackingNumber: detail.originalTrackingNumber,
    deliveredAt: detail.deliveredAt,
    expiresAt: detail.expiresAt,
    refundId: detail.refundId,
    refundPaymentStatus: detail.refundPaymentStatus,
    refundAmount: detail.refundAmount,
  };
}
