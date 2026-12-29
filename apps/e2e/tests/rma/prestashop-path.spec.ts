/**
 * RMA e2e (#4624): the whole return path on PrestaShop, live against the
 * `olrma` stack. A fresh paid order is invoiced in inFakt, the buyer's
 * merchandise return arrives from the shop, the parcel is received and the unit
 * goes back on stock in PrestaShop, and one click on the return page records
 * the refund and issues the correction.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import {
  createPsOrder,
  createPsReturn,
  psOrderInOl,
  psStock,
  waitForPsReturn,
} from '../../src/support/rma-ps-flow';
import { correctionsOf } from '../../src/support/rma-shoper-flow';

const RMA = process.env.E2E_RMA === '1';

interface Detail {
  lines: Array<{ id: string }>;
  refunds: Array<{ amount: string }>;
}

test.describe('RMA PrestaShop path (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 600_000 });

  test('PrestaShop: a return from the shop is received, restocked, refunded and corrected in one click', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const psId = await ol.connectionId('prestashop');
    const infaktId = await ol.connectionId('infakt');

    const order = await createPsOrder(Number(process.env.E2E_RMA_PS_PATH_ORDER ?? 8));
    const internalOrderId = await psOrderInOl(ol, jobs, psId, order.reference);
    const invoice = await ol.post<{ id: string; status: string; providerInvoiceNumber?: string }>(
      '/invoices',
      { connectionId: infaktId, orderId: internalOrderId, idempotencyKey: `rma-e2e-ps-${order.id}` }
    );
    expect(invoice.body.status, JSON.stringify(invoice.body)).toBe('issued');

    const ps = await createPsReturn(order.id, 1);
    const returnId = await waitForPsReturn(ol, jobs, psId, ps.id);
    const lineId = (await ol.get<Detail>(`/returns/${returnId}`)).lines[0]?.id ?? '';
    const before = await psStock(ps.productId, ps.attributeId);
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
    expect(await psStock(ps.productId, ps.attributeId)).toBe(before + 1);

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
      platform: 'prestashop',
      status: 'ok',
      note:
        `PS order ${order.reference}, inFakt invoice ${invoice.body.providerInvoiceNumber ?? invoice.body.id}; ` +
        `return ${ps.id} from the shop received and restocked (${before} -> ${before + 1}); ` +
        `one click recorded the ${detail.refunds[0]?.amount} PLN refund and issued correction ${correction?.id}`,
      channelResponse: { refunds: detail.refunds, correction },
    });
  });
});
