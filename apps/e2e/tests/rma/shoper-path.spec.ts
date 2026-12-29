/**
 * RMA e2e (#4624): the whole return path on Shoper, live against the `olrma`
 * stack. Shoper's API gives integrations no returns, so the operator records the
 * return in OpenLinker for a fresh, invoiced order; the parcel is received, the
 * unit goes back on stock in Shoper, and one click on the return page records
 * the refund and issues the inFakt correction.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { correctionsOf, createShoperOrder } from '../../src/support/rma-shoper-flow';
import { findOrderByNumber } from '../../src/support/rma-shopify-flow';

const RMA = process.env.E2E_RMA === '1';
const SKU = process.env.E2E_RMA_SHOPER_SKU ?? 'SHO-SYLVECO';
const STOCK_ID = Number(process.env.E2E_RMA_SHOPER_STOCK_ID ?? 219);

/** The product's stock in Shoper, read straight from the shop's REST API. */
async function shoperStock(): Promise<number> {
  const response = await fetch(
    `${process.env.E2E_SHOPER_URL}/webapi/rest/product-stocks/${STOCK_ID}`,
    {
      headers: { Authorization: `Bearer ${process.env.E2E_SHOPER_TOKEN}` },
    }
  );
  const body = (await response.json()) as { stock?: string | number };
  return Number(body.stock);
}

interface Detail {
  lines: Array<{ id: string }>;
  refunds: Array<{ amount: string }>;
}

test.describe('RMA Shoper path (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 600_000 });

  test('Shoper: a recorded return is received, restocked in the shop, refunded and corrected in one click', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const shoperId = await ol.connectionId('shoper');
    const infaktId = await ol.connectionId('infakt');

    const number = await createShoperOrder(1);
    const order = await ol.waitFor(`Shoper order ${number} in OpenLinker`, async () => {
      await jobs.trigger({ connectionId: shoperId, jobType: 'marketplace.orders.poll' });
      return findOrderByNumber(ol, shoperId, number);
    });
    const internalOrderId = order.internalOrderId;
    const invoice = await ol.post<{ id: string; status: string; providerInvoiceNumber?: string }>(
      '/invoices',
      {
        connectionId: infaktId,
        orderId: internalOrderId,
        idempotencyKey: `rma-e2e-shoper-${number}`,
      }
    );
    expect(invoice.body.status, JSON.stringify(invoice.body)).toBe('issued');

    const recorded = await ol.post<{ returnId: string }>('/returns/record', {
      internalOrderId,
      sourceConnectionId: shoperId,
      lines: [{ sku: SKU, reason: 'withdrawal', quantityAdvised: 1 }],
    });
    expect(recorded.status, JSON.stringify(recorded.body)).toBeLessThan(300);
    const returnId = recorded.body.returnId;
    const lineId = (await ol.get<Detail>(`/returns/${returnId}`)).lines[0]?.id ?? '';
    const before = await shoperStock();
    const received = await ol.post(`/returns/${returnId}/lines/${lineId}/receive`, {
      quantity: 1,
    });
    expect(received.status, JSON.stringify(received.body)).toBeLessThan(300);
    const disposed = await ol.post<{ restockBlocked?: unknown }>(
      `/returns/${returnId}/lines/${lineId}/dispose`,
      { quantity: 1, disposition: 'restock' }
    );
    expect(disposed.status, JSON.stringify(disposed.body)).toBeLessThan(300);
    expect(disposed.body.restockBlocked ?? null, JSON.stringify(disposed.body)).toBeNull();
    expect(await shoperStock()).toBe(before + 1);

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await page.getByRole('button', { name: /^(Zwróć .* w |Oznacz .* jako zwrócone)/ }).click();
    await expect(page.getByText(/Korekta faktury wystawiona/).first()).toBeVisible({
      timeout: 120_000,
    });
    const detail = await ol.get<Detail>(`/returns/${returnId}`);
    expect(detail.refunds).toHaveLength(1);
    const correction = (await correctionsOf(ol, internalOrderId)).find(
      (c) => c.status === 'issued'
    );
    expect(correction).toBeDefined();

    await page.reload();
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'path',
      platform: 'shoper',
      status: 'ok',
      note:
        `Shoper order ${number}, inFakt invoice ${invoice.body.providerInvoiceNumber ?? invoice.body.id}; ` +
        `return recorded in OpenLinker, received and restocked in Shoper (${before} -> ${before + 1}); ` +
        `one click recorded the ${detail.refunds[0]?.amount} PLN refund and issued correction ${correction?.id}`,
      channelResponse: { refunds: detail.refunds, correction },
    });
  });
});
