/**
 * WooCommerce refunds (#4624 E2)
 *
 * Reading an order's refunds (`RefundSourceReader`) and asking WooCommerce to
 * refund (`RefundExecutor`) over `GET|POST /orders/{id}/refunds`.
 *
 * WooCommerce takes no idempotency key, so the refund carries OpenLinker's key
 * in its reason, and a retry first looks for a refund already holding it - one
 * logical refund never becomes two. `api_refund: true` asks the payment gateway
 * to move the money; a gateway that cannot refunds nothing and WooCommerce
 * creates nothing, which is reported as a denial with WooCommerce's own words.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters/order-source
 */
import type {
  ExecuteRefundCommand,
  RefundExecutionResult,
  SourceRefundObservation,
} from '@openlinker/core/orders';

import { WooCommerceHttpResponseException } from '../../http/woocommerce-http-response.exception';
import type { IWooCommerceHttpClient } from '../../http/woocommerce-http-client.interface';

interface WooRefundWire {
  id: number;
  amount?: string;
  reason?: string;
  date_created_gmt?: string;
  refunded_payment?: boolean;
}

/** The marker a refund's reason carries, so a retry can find it. */
export function refundMarker(idempotencyKey: string): string {
  return `[OL ${idempotencyKey}]`;
}

function gmt(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value.endsWith('Z') ? value : `${value}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function listWooCommerceRefunds(
  http: IWooCommerceHttpClient,
  externalOrderId: string
): Promise<SourceRefundObservation[]> {
  const order = await http.get<{ currency?: string }>(
    `orders/${encodeURIComponent(externalOrderId)}`
  );
  const refunds = await http.get<WooRefundWire[]>(
    `orders/${encodeURIComponent(externalOrderId)}/refunds`,
    {
      per_page: 100,
    }
  );
  return refunds
    .filter((r) => r.amount !== undefined && Number(r.amount) > 0)
    .map((r) => ({
      externalRefundId: String(r.id),
      amount: Number(r.amount).toFixed(2),
      currency: (order.currency ?? '').toUpperCase(),
      occurredAt: gmt(r.date_created_gmt),
    }));
}

export async function executeWooCommerceRefund(
  http: IWooCommerceHttpClient,
  command: ExecuteRefundCommand
): Promise<RefundExecutionResult> {
  if (command.externalOrderId === null) {
    return {
      outcome: 'denied',
      providerRefundId: null,
      refundedAt: null,
      providerMessage:
        'The return names no WooCommerce order, so there is nothing to refund against.',
    };
  }
  const path = `orders/${encodeURIComponent(command.externalOrderId)}/refunds`;
  const marker = refundMarker(command.idempotencyKey);

  const existing = (await http.get<WooRefundWire[]>(path, { per_page: 100 })).find((r) =>
    (r.reason ?? '').includes(marker)
  );
  if (existing) return toResult(existing);

  const reason = [command.note, marker]
    .filter((p): p is string => !!p && p.trim() !== '')
    .join(' ');
  try {
    const created = await http.post<WooRefundWire>(path, {
      amount: command.amount,
      reason,
      api_refund: true,
    });
    return toResult(created);
  } catch (error) {
    // A 4xx is WooCommerce saying no (a gateway that cannot refund, an amount over
    // what is left): nothing was created. Anything else stays in doubt and throws.
    if (
      error instanceof WooCommerceHttpResponseException &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      return {
        outcome: 'denied',
        providerRefundId: null,
        refundedAt: null,
        providerMessage: error.message,
      };
    }
    throw error;
  }
}

function toResult(refund: WooRefundWire): RefundExecutionResult {
  const refundedAt = gmt(refund.date_created_gmt);
  // `refunded_payment` is WooCommerce saying the gateway moved the money.
  return refund.refunded_payment === true && refundedAt !== null
    ? {
        outcome: 'refunded',
        providerRefundId: String(refund.id),
        refundedAt,
        providerMessage: null,
      }
    : {
        outcome: 'accepted',
        providerRefundId: String(refund.id),
        refundedAt: null,
        providerMessage:
          'WooCommerce recorded the refund; the payment gateway has not confirmed it moved the money.',
      };
}
