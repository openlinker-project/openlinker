/**
 * Allegro refund executor (#4624 E2)
 *
 * Asks Allegro to refund the buyer for returned lines: `POST /payments/refunds`
 * against the checkout form's payment, by quantity per order line, plus the
 * delivery when the amount covers it. When the operator refunds less than the
 * lines are worth, the amount is spread over the lines by value instead.
 *
 * Allegro takes no idempotency key on this call. Before posting, the order's
 * refunds are read and one that already covers the same lines and amount and is
 * not failed is returned instead - a retry after a lost response never refunds
 * twice. Core blocks a second attempt after any in-doubt answer anyway; this is
 * the platform-side half of the same promise.
 *
 * Allegro settles a refund asynchronously: `SUCCESS` is the only status that
 * means the money moved, so anything else is reported as accepted.
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters
 */
import { createHash } from 'node:crypto';
import type { ExecuteRefundCommand, RefundExecutionResult } from '@openlinker/core/orders';

import { AllegroApiException } from '../../domain/exceptions/allegro-api.exception';
import type { IAllegroHttpClient } from '../http/allegro-http-client.interface';

interface CheckoutFormForRefund {
  payment?: { id?: string } | null;
  lineItems?: Array<{ id: string; quantity: number; price: { amount: string; currency: string } }>;
  delivery?: { cost?: { amount: string; currency: string } };
}

interface RefundWire {
  id?: string;
  status?: string;
  createdAt?: string;
  totalValue?: { amount?: string; currency?: string };
  lineItems?: Array<{ id?: string; quantity?: number; value?: { amount?: string } }>;
}

type RefundLine =
  | { id: string; type: 'QUANTITY'; quantity: number }
  | { id: string; type: 'AMOUNT'; value: { amount: string; currency: string } };

const FAILED = new Set(['FAILURE', 'CANCELED', 'CANCELLED']);
const cents = (amount: string | number): number => Math.round(Number(amount) * 100);
const money = (c: number): string => (c / 100).toFixed(2);

/** A UUID (version 5 layout) fixed by the caller's idempotency key: the same refund always sends the same one. */
export function commandIdFor(idempotencyKey: string): string {
  const h = createHash('sha256').update(`allegro-refund:${idempotencyKey}`).digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function executeAllegroRefund(
  http: IAllegroHttpClient,
  command: ExecuteRefundCommand
): Promise<RefundExecutionResult> {
  const denied = (message: string): RefundExecutionResult => ({
    outcome: 'denied',
    providerRefundId: null,
    refundedAt: null,
    providerMessage: message,
  });
  if (command.externalOrderId === null)
    return denied('The return names no Allegro order to refund against.');
  const form = (
    await http.get<CheckoutFormForRefund>(`/order/checkout-forms/${command.externalOrderId}`)
  ).data;
  const paymentId = form.payment?.id;
  if (!paymentId) return denied('The Allegro order has no payment to refund.');

  const plan = planRefund(form, command);
  if (typeof plan === 'string') return denied(plan);

  const previous = await http.get<{ refunds?: RefundWire[] }>('/payments/refunds', {
    queryParams: { 'order.id': command.externalOrderId, limit: 100 },
  });
  const same = (previous.data.refunds ?? []).find(
    (r) =>
      !FAILED.has(r.status ?? '') && cents(r.totalValue?.amount ?? '0') === cents(command.amount)
  );
  if (same) return toResult(same);

  const body: Record<string, unknown> = {
    // Allegro requires the order and a command id; the command id is its
    // idempotency key, so it is derived from ours and a retry repeats it.
    order: { id: command.externalOrderId },
    commandId: commandIdFor(command.idempotencyKey),
    payment: { id: paymentId },
    reason:
      command.reason === 'defective' ||
      command.reason === 'not_as_described' ||
      command.reason === 'wrong_item'
        ? 'COMPLAINT'
        : 'REFUND',
    lineItems: plan.lines,
    ...(plan.deliveryCents > 0
      ? { delivery: { value: { amount: money(plan.deliveryCents), currency: command.currency } } }
      : {}),
    ...(command.note ? { sellerComment: command.note.slice(0, 500) } : {}),
  };
  try {
    return toResult((await http.post<RefundWire>('/payments/refunds', body)).data);
  } catch (error) {
    // A 4xx is Allegro refusing the refund outright; nothing was created.
    if (
      error instanceof AllegroApiException &&
      (error.statusCode ?? 0) >= 400 &&
      (error.statusCode ?? 0) < 500
    ) {
      const detail = error.allegroErrors
        ?.map((e) => e.userMessage ?? e.message)
        .filter(Boolean)
        .join('; ');
      return denied(detail || error.message);
    }
    throw error;
  }
}

/**
 * Lines by quantity when the amount is what those lines cost (plus delivery up
 * to what was paid for it); otherwise the amount spread over the lines by value.
 */
export function planRefund(
  form: CheckoutFormForRefund,
  command: ExecuteRefundCommand
): { lines: RefundLine[]; deliveryCents: number } | string {
  const items = new Map((form.lineItems ?? []).map((li) => [li.id, li]));
  const wanted = (command.lines ?? [])
    .map((l) => ({
      item: l.sourceOrderLineId === null ? undefined : items.get(l.sourceOrderLineId),
      quantity: l.quantity,
    }))
    .filter(
      (l): l is { item: NonNullable<typeof l.item>; quantity: number } =>
        l.item !== undefined && l.quantity > 0
    );
  if (wanted.length === 0) return 'The returned lines do not match any line of the Allegro order.';

  const amount = cents(command.amount);
  const lineValue = wanted.reduce(
    (n, l) => n + cents(l.item.price.amount) * Math.min(l.quantity, l.item.quantity),
    0
  );
  const delivery = cents(form.delivery?.cost?.amount ?? '0');

  if (amount >= lineValue && amount - lineValue <= delivery) {
    return {
      lines: wanted.map((l) => ({
        id: l.item.id,
        type: 'QUANTITY',
        quantity: Math.min(l.quantity, l.item.quantity),
      })),
      deliveryCents: amount - lineValue,
    };
  }
  if (amount > lineValue)
    return 'The amount is more than the returned lines and the delivery cost.';

  let left = amount;
  const lines: RefundLine[] = [];
  for (const l of wanted) {
    const part = Math.min(left, cents(l.item.price.amount) * Math.min(l.quantity, l.item.quantity));
    if (part <= 0) break;
    lines.push({
      id: l.item.id,
      type: 'AMOUNT',
      value: { amount: money(part), currency: command.currency },
    });
    left -= part;
  }
  return { lines, deliveryCents: 0 };
}

function toResult(refund: RefundWire): RefundExecutionResult {
  const at = refund.createdAt ? new Date(refund.createdAt) : null;
  return refund.status === 'SUCCESS' && at !== null && !Number.isNaN(at.getTime())
    ? {
        outcome: 'refunded',
        providerRefundId: refund.id ?? null,
        refundedAt: at,
        providerMessage: null,
      }
    : {
        outcome: 'accepted',
        providerRefundId: refund.id ?? null,
        refundedAt: null,
        providerMessage: refund.status ? `Allegro refund status: ${refund.status}` : null,
      };
}
