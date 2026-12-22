/**
 * WooCommerce refunds (#4624 E2)
 *
 * Reading an order's refunds (`RefundSourceReader`) and asking WooCommerce to
 * refund (`RefundExecutor`) over `GET|POST /orders/{id}/refunds`.
 *
 * WooCommerce takes no idempotency key, so the refund carries OpenLinker's key
 * in its reason, and a retry first looks for a refund already holding it - one
 * logical refund never becomes two. `api_refund: true` asks the payment gateway
 * to move the money when it can; for one that cannot (bank transfer, cash on
 * delivery) the refund is recorded in the shop and the merchant pays it out,
 * which the result says in words. A refusal is reported as a denial with
 * WooCommerce's own words.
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
  line_items?: WooRefundLineWire[];
}

/**
 * A refund's line. Its own `id` is the refund line, not the order line; the
 * order line it refunds is `refunded_item_id` (WC 6+) or, on older stores, the
 * `_refunded_item_id` meta. `quantity` is negative on a refund.
 */
interface WooRefundLineWire {
  id?: number;
  quantity?: number;
  refunded_item_id?: number;
  meta_data?: Array<{ key?: string; value?: unknown }>;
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
    `/wp-json/wc/v3/orders/${encodeURIComponent(externalOrderId)}`
  );
  const refunds = await http.get<WooRefundWire[]>(
    `/wp-json/wc/v3/orders/${encodeURIComponent(externalOrderId)}/refunds`,
    {
      per_page: 100,
    }
  );
  return refunds
    .filter((r) => r.amount !== undefined && Number(r.amount) > 0)
    .map((r) => {
      const lines = (r.line_items ?? []).flatMap(toRefundedOrderLine);
      return {
        externalRefundId: String(r.id),
        amount: Number(r.amount).toFixed(2),
        currency: (order.currency ?? '').toUpperCase(),
        occurredAt: gmt(r.date_created_gmt),
        ...(lines.length > 0 ? { lines } : {}),
      };
    });
}

function toRefundedOrderLine(
  line: WooRefundLineWire
): Array<{ sourceOrderLineId: string; quantity?: number }> {
  const meta = line.meta_data?.find((m) => m.key === '_refunded_item_id')?.value;
  const orderLineId = line.refunded_item_id ?? Number(meta);
  if (!Number.isInteger(orderLineId) || orderLineId <= 0) return [];
  // An amount refunded on a line with no units restocked reports 0: the line is
  // named, the units are not.
  const units = Math.abs(Number(line.quantity ?? 0));
  return [
    {
      sourceOrderLineId: String(orderLineId),
      ...(Number.isInteger(units) && units > 0 ? { quantity: units } : {}),
    },
  ];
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
  const path = `/wp-json/wc/v3/orders/${encodeURIComponent(command.externalOrderId)}/refunds`;
  const marker = refundMarker(command.idempotencyKey);

  const existing = (await http.get<WooRefundWire[]>(path, { per_page: 100 })).find((r) =>
    (r.reason ?? '').includes(marker)
  );
  if (existing) return toResult(existing);

  const reason = [command.note, marker]
    .filter((p): p is string => !!p && p.trim() !== '')
    .join(' ');
  const gateway = await gatewayRefunds(http, command.externalOrderId);
  try {
    const created = await http.post<WooRefundWire>(path, {
      amount: command.amount,
      reason,
      api_refund: gateway.refunds,
    });
    return gateway.refunds ? toResult(created) : recordedOnly(created, gateway.title);
  } catch (error) {
    // A 4xx is WooCommerce refusing the request (an amount over what is left, an
    // invalid order): nothing was created. A gateway that fails to send the money
    // answers 500, so it lands in doubt with everything else that is not a 4xx.
    if (
      error instanceof WooCommerceHttpResponseException &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      return {
        outcome: 'denied',
        providerRefundId: null,
        refundedAt: null,
        // The shop's own words; `error.message` is OpenLinker's text with the URL.
        providerMessage: error.shopMessage ?? null,
      };
    }
    throw error;
  }
}

/**
 * Whether the order's payment gateway can send money back itself. A gateway
 * that cannot makes WooCommerce refuse an `api_refund`. An unreadable gateway
 * is treated as one that cannot.
 */
async function gatewayRefunds(
  http: IWooCommerceHttpClient,
  externalOrderId: string
): Promise<{ refunds: boolean; title: string }> {
  const order = await http.get<{ payment_method?: string; payment_method_title?: string }>(
    `/wp-json/wc/v3/orders/${encodeURIComponent(externalOrderId)}`
  );
  const id = order.payment_method ?? '';
  const title = order.payment_method_title || id || 'unknown';
  if (id === '') return { refunds: false, title };
  try {
    const gw = await http.get<{ method_supports?: string[] }>(
      `/wp-json/wc/v3/payment_gateways/${encodeURIComponent(id)}`
    );
    return { refunds: (gw.method_supports ?? []).includes('refunds'), title };
  } catch {
    return { refunds: false, title };
  }
}

/** The shop's books say refunded; the money is the merchant's to send. */
function recordedOnly(refund: WooRefundWire, gateway: string): RefundExecutionResult {
  const refundedAt = gmt(refund.date_created_gmt);
  return {
    outcome: refundedAt === null ? 'accepted' : 'refunded',
    providerRefundId: String(refund.id),
    refundedAt,
    providerMessage: `WooCommerce recorded the refund. The payment method "${gateway}" cannot send money back, so pay the buyer yourself.`,
  };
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
