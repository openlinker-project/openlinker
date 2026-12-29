/**
 * RMA e2e: a Shopify return as OpenLinker sees it (#4624).
 *
 * Creates a paid, fulfilled order on the dev store, waits for OpenLinker to
 * ingest it, asks for a return of it, and waits for that return in
 * OpenLinker, attributed to the order. Shared by the E0 and E3 specs.
 *
 * @module apps/e2e/src/support
 */
import type { ShopifyAdmin } from '../api/shopify-admin';
import type { RmaOl, ReturnListPage } from './rma-ol';

export async function shopifyReturnInOl(
  ol: RmaOl,
  shopify: ShopifyAdmin,
  jobs: { trigger(input: { connectionId: string; jobType: string }): Promise<string> },
  connectionId: string,
  variantId: string,
  amount: string,
): Promise<{ returnId: string }> {
  const order = await shopify.createFulfilledOrder([{ variantId, quantity: 1 }], amount);
  const orderNumber = order.name.replace(/^#/, '');
  await ol.waitFor(`order ${order.name} in OpenLinker`, async () => {
    await jobs.trigger({ connectionId, jobType: 'marketplace.orders.poll' });
    return findOrderByNumber(ol, connectionId, orderNumber);
  });

  const shopifyReturnId = (await shopify.requestReturn(order.id)).split('/').pop() ?? '';
  const ingested = await ol.waitFor(`return ${shopifyReturnId} in OpenLinker`, async () => {
    await jobs.trigger({ connectionId, jobType: 'marketplace.returns.poll' });
    const page = await ol.get<ReturnListPage>(`/returns?sourceConnectionId=${connectionId}&limit=100`);
    const match = page.items.find((item) => item.externalReturnId === shopifyReturnId);
    return match !== undefined && match.internalOrderId !== null ? match : undefined;
  });
  return { returnId: ingested.id };
}

/** The order whose own number is exactly this one: search matches by fragment, so filter after it. */
export async function findOrderByNumber(
  ol: RmaOl,
  connectionId: string,
  orderNumber: string,
): Promise<{ internalOrderId: string } | undefined> {
  const page = await ol.get<{
    items: Array<{ internalOrderId: string; orderSnapshot: { orderNumber?: string; externalOrderId?: string } }>;
  }>(`/orders?search=${encodeURIComponent(orderNumber)}&sourceConnectionId=${connectionId}&limit=20`);
  return page.items.find(
    (item) =>
      item.orderSnapshot.orderNumber === orderNumber || item.orderSnapshot.externalOrderId === orderNumber,
  );
}
