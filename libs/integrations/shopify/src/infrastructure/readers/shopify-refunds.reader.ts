/**
 * Shopify refunds reader (#4624 E7)
 *
 * The refunds a Shopify order holds, made in OpenLinker or in the Shopify
 * admin, as neutral observations. Each names the order lines it covers by the
 * same line id the order mapper writes, so a return is settled by order line,
 * never by amount.
 *
 * @module libs/integrations/shopify/src/infrastructure/readers
 */
import type { SourceRefundObservation } from '@openlinker/core/orders';
import { fromShopifyGid, toShopifyGid } from '../../domain/policies/shopify-gid.policy';
import type { ShopifyGraphqlClient } from '../http/shopify-graphql-client';

/** Shopify answers at most this many refunds per order in one read; an order carries far fewer. */
const REFUNDS_LIMIT = 50;
const LINES_LIMIT = 100;

export const ORDER_REFUNDS_QUERY = `query OlOrderRefunds($id: ID!) {
  order(id: $id) {
    refunds(first: ${REFUNDS_LIMIT}) {
      id
      createdAt
      processedAt
      totalRefundedSet { shopMoney { amount currencyCode } }
      refundLineItems(first: ${LINES_LIMIT}) { nodes { quantity lineItem { id } } }
    }
  }
}`;

interface ShopifyRefundWire {
  id: string;
  createdAt?: string | null;
  processedAt?: string | null;
  totalRefundedSet?: { shopMoney?: { amount?: string; currencyCode?: string } } | null;
  refundLineItems?: {
    nodes?: Array<{ quantity?: number | null; lineItem?: { id?: string } | null }>;
  } | null;
}

export function toShopifyRefundObservations(
  refunds: readonly ShopifyRefundWire[]
): SourceRefundObservation[] {
  return refunds
    .filter(
      (r) =>
        r.totalRefundedSet?.shopMoney?.amount !== undefined &&
        r.totalRefundedSet.shopMoney.currencyCode
    )
    .map((r) => {
      const at = r.processedAt ?? r.createdAt ?? null;
      const lines = (r.refundLineItems?.nodes ?? []).flatMap((n) => {
        const id = n.lineItem?.id;
        if (typeof id !== 'string') return [];
        const units = n.quantity;
        return [
          {
            sourceOrderLineId: fromShopifyGid(id),
            // Units let a 1-unit refund settle 1 unit, not the whole returned line.
            ...(typeof units === 'number' && Number.isInteger(units) && units > 0
              ? { quantity: units }
              : {}),
          },
        ];
      });
      return {
        externalRefundId: fromShopifyGid(r.id),
        amount: r.totalRefundedSet?.shopMoney?.amount as string,
        currency: r.totalRefundedSet?.shopMoney?.currencyCode as string,
        occurredAt: at === null ? null : new Date(at),
        ...(lines.length > 0 ? { lines } : {}),
      };
    });
}

export async function listShopifyRefunds(
  client: ShopifyGraphqlClient,
  externalOrderId: string
): Promise<SourceRefundObservation[]> {
  const data = await client.query<{ order: { refunds: ShopifyRefundWire[] } | null }>(
    ORDER_REFUNDS_QUERY,
    {
      id: toShopifyGid('Order', externalOrderId),
    }
  );
  return toShopifyRefundObservations(data.order?.refunds ?? []);
}
