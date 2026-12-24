/**
 * RMA e2e (#4624): the whole return path on Erli, live against the `olrma`
 * stack and the Erli sandbox shop Demo-OL. The buyer buys the rose soap
 * there and files a return in the buyer account; the order's Erli id goes in
 * `E2E_RMA_ERLI_PATH_ORDER` (apps/e2e/.env).
 *
 * The order is fetched by its id ("fetch this order now"), never by the inbox
 * poll. Erli has no refund API, so the money step records a refund made in the
 * Erli panel, and OpenLinker does not change the Erli order's status: both are
 * stated in the matrix cell, not hidden.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { psPhp, psStock } from '../../src/support/rma-ps-flow';
import { correctionsOf } from '../../src/support/rma-shoper-flow';

const RMA = process.env.E2E_RMA === '1';
const ORDER = process.env.E2E_RMA_ERLI_PATH_ORDER ?? '';
/** The rose soap's PrestaShop combination; PrestaShop is the soap's stock master. */
const ROSE_SOAP_COMBINATION = 44;

interface ReturnListPage {
  items: Array<{ id: string; externalReturnId: string | null }>;
}
interface Detail {
  internalOrderId: string | null;
  refunds: Array<{ amount: string; executedBy: string }>;
  lines: Array<{
    id: string;
    resolvedOrderLineId: string | null;
    quantityAdvised: number;
    quantityReceived: number;
  }>;
}

test.describe('RMA Erli path (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 600_000 });

  test('Erli: a buyer return is fetched with its order, received, restocked, refunded and corrected', async ({
    page,
    env,
  }, testInfo) => {
    test.skip(
      ORDER === '',
      'set E2E_RMA_ERLI_PATH_ORDER to the Erli id of an order bought on Demo-OL with a return filed'
    );
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const erliId = await ol.connectionId('erli', 'Demo-OL');
    const infaktId = await ol.connectionId('infakt');
    const key = `erli:${ORDER}:0`;

    const fetched = await ol.post(`/connections/${erliId}/source-orders/sync`, {
      reference: ORDER,
    });
    expect([202, 409], JSON.stringify(fetched.body)).toContain(fetched.status);
    const returnId = await ol.waitFor(`Erli return ${key} in OpenLinker`, async () => {
      const list = await ol.get<ReturnListPage>(
        `/returns?sourceConnectionId=${erliId}&limit=100`
      );
      return list.items.find((item) => item.externalReturnId === key)?.id;
    });

    // Re-reading the return ties its lines to the order lines (a return ingested before the order was
    // known is tied here); the per-return sync is what runs that.
    const resync = await ol.post('/sync/jobs', {
      connectionId: erliId,
      jobType: 'marketplace.return.sync',
      payload: { schemaVersion: 1, externalReturnId: key, eventKey: `e2e-${Date.now()}`, occurredAt: new Date().toISOString() },
      idempotencyKey: `e2e-erli-path-${Date.now()}`,
    });
    expect(resync.status, JSON.stringify(resync.body)).toBeLessThan(300);
    const detail = await ol.waitFor('the Erli return line tied to its order line', async () => {
      const d = await ol.get<Detail>(`/returns/${returnId}`);
      return d.lines.some((l) => l.resolvedOrderLineId !== null) ? d : undefined;
    });
    const internalOrderId = detail.internalOrderId;
    expect(internalOrderId, 'the return is joined to its order').not.toBeNull();
    const line = detail.lines.find((l) => l.resolvedOrderLineId !== null);

    // The order's invoice: issued now, or the one an earlier run already issued (409).
    const invoice = await ol.post('/invoices', {
      connectionId: infaktId,
      orderId: internalOrderId,
      idempotencyKey: `rma-e2e-erli-${internalOrderId}`,
    });
    expect([201, 409], JSON.stringify(invoice.body)).toContain(invoice.status);

    const productId = Number(
      await psPhp(`echo (int) (new Combination(${ROSE_SOAP_COMBINATION}))->id_product;`)
    );
    const before = await psStock(productId, ROSE_SOAP_COMBINATION);
    if (line!.quantityReceived === 0) {
      const received = await ol.post(`/returns/${returnId}/lines/${line!.id}/receive`, {
        quantity: line!.quantityAdvised,
      });
      expect(received.status, JSON.stringify(received.body)).toBeLessThan(300);
      const disposed = await ol.post<{ restockBlocked?: unknown }>(
        `/returns/${returnId}/lines/${line!.id}/dispose`,
        { quantity: line!.quantityAdvised, disposition: 'restock' }
      );
      expect(disposed.status, JSON.stringify(disposed.body)).toBeLessThan(300);
      expect(disposed.body.restockBlocked ?? null, JSON.stringify(disposed.body)).toBeNull();
      expect(await psStock(productId, ROSE_SOAP_COMBINATION)).toBe(
        before + line!.quantityAdvised
      );
    }

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
    await expect(page.locator('main')).toBeVisible();
    // Erli takes no refund over the API: the page records one made in the Erli panel. A run that
    // already recorded it (and its correction) is picked up again, not refunded twice.
    if ((await ol.get<Detail>(`/returns/${returnId}`)).refunds.length === 0) {
      await page.getByRole('button', { name: /^(Zwróć .* w |Oznacz .* jako zwrócone)/ }).click();
      await expect(page.getByText(/Korekta faktury wystawiona/).first()).toBeVisible({
        timeout: 120_000,
      });
    }
    const after = await ol.get<Detail>(`/returns/${returnId}`);
    expect(after.refunds).toHaveLength(1);
    const correction = (await correctionsOf(ol, internalOrderId!)).find(
      (c) => c.status === 'issued'
    );
    expect(correction, 'the inFakt correction is issued').toBeDefined();

    await page.reload();
    await expect(page.locator('main')).toBeVisible();
    await recordCell(page, testInfo, {
      feature: 'path',
      platform: 'erli',
      status: 'ok',
      note:
        `Erli order ${ORDER}: return ${key} fetched with the order, received and restocked in PrestaShop ` +
        `(+${line!.quantityAdvised}), refund of ${after.refunds[0]?.amount} PLN recorded (Erli has no refund API, ` +
        `the money goes back in the Erli panel), inFakt correction issued. OpenLinker does not change the Erli ` +
        `order status to "returned".`,
      channelResponse: { refunds: after.refunds },
    });
  });
});
