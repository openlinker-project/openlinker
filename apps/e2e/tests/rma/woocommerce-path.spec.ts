/**
 * RMA e2e (#4624): the whole return path on WooCommerce, live against the
 * `olrma` stack. WooCommerce has no returns of its own, so the operator records
 * the return in OpenLinker; from there it is received, the unit goes back on
 * stock in the shop, and one click on the return page refunds in the shop and
 * issues the inFakt correction.
 *
 * The WooCommerce connection is the shop's own system of record here
 * (ProductMaster + InventoryMaster), which is how a WooCommerce store runs.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { correctionsOf } from '../../src/support/rma-shoper-flow';
import { wooOrderInOl, wp } from '../../src/support/rma-woo-flow';

const RMA = process.env.E2E_RMA === '1';
const SKU = 'WC-JEANS-S';

interface Detail {
  lines: Array<{ id: string; quantityReceived: number; quantityRestocked: number }>;
  refunds: Array<{ amount: string; executedBy: string }>;
}

test.describe('RMA WooCommerce path (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 600_000 });

  test('WooCommerce: a recorded return is received, restocked in the shop, refunded and corrected in one click', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const wooId = await ol.connectionId('woocommerce');
    const infaktId = await ol.connectionId('infakt');
    const connection = await ol.get<{
      config: Record<string, unknown>;
      enabledCapabilities: string[];
    }>(`/connections/${wooId}`);
    await ol.patch(`/connections/${wooId}`, {
      config: { ...connection.config, refundsEnabled: true },
      enabledCapabilities: [
        ...new Set([...connection.enabledCapabilities, 'ProductMaster', 'InventoryMaster']),
      ],
    });

    try {
      const [orderId] = (
        await wp(
          `$p=wc_get_product_id_by_sku('${SKU}');$o=wc_create_order();$o->add_product(wc_get_product($p),1);` +
            "$o->set_billing_email('rma-e2e@example.com');$o->set_billing_first_name('Anna');$o->set_billing_last_name('Testowa');" +
            "$o->set_billing_address_1('ul. Testowa 1');$o->set_billing_city('Warszawa');$o->set_billing_postcode('00-001');$o->set_billing_country('PL');" +
            "$o->set_payment_method('bacs');$o->set_payment_method_title('Przelew bankowy');" +
            "$o->calculate_totals();$o->update_status('completed');echo $o->get_id();"
        )
      )
        .trim()
        .split(' ');
      const internalOrderId = await wooOrderInOl(ol, jobs, wooId, orderId);
      const invoice = await ol.post<{ id: string; status: string; providerInvoiceNumber?: string }>(
        '/invoices',
        {
          connectionId: infaktId,
          orderId: internalOrderId,
          idempotencyKey: `rma-e2e-woo-${orderId}`,
        }
      );
      expect(invoice.body.status, JSON.stringify(invoice.body)).toBe('issued');

      const recorded = await ol.post<{ returnId: string }>('/returns/record', {
        internalOrderId,
        sourceConnectionId: wooId,
        lines: [{ sku: SKU, reason: 'withdrawal', quantityAdvised: 1 }],
      });
      expect(recorded.status, JSON.stringify(recorded.body)).toBeLessThan(300);
      const returnId = recorded.body.returnId;
      const lineId = (await ol.get<Detail>(`/returns/${returnId}`)).lines[0]?.id ?? '';

      const stock = async (): Promise<number> =>
        Number(
          (
            await wp(
              `echo wc_get_product(wc_get_product_id_by_sku('${SKU}'))->get_stock_quantity();`
            )
          ).trim()
        );
      const before = await stock();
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
      expect(await stock()).toBe(before + 1);

      // One click: refund in the shop, then the correction from the issued invoice.
      await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
      await page.getByRole('button', { name: /^Zwróć .* w / }).click();
      await expect(page.getByText(/Korekta faktury wystawiona/).first()).toBeVisible({
        timeout: 120_000,
      });

      const refunds = (await wp(`echo count(wc_get_order(${orderId})->get_refunds());`)).trim();
      expect(refunds).toBe('1');
      const detail = await ol.get<Detail>(`/returns/${returnId}`);
      expect(detail.refunds).toEqual([expect.objectContaining({ executedBy: 'refund_executor' })]);
      const corrections = await correctionsOf(ol, internalOrderId);
      const correction = corrections.find((c) => c.status === 'issued');
      expect(correction, JSON.stringify(corrections)).toBeDefined();

      await page.reload();
      await expect(page.locator('main')).toBeVisible();
      await recordCell(page, testInfo, {
        feature: 'path',
        platform: 'woocommerce',
        status: 'ok',
        note:
          `WC order ${orderId}, inFakt invoice ${invoice.body.providerInvoiceNumber ?? invoice.body.id}; ` +
          `return recorded in OpenLinker, 1 unit received and restocked in the shop (${before} -> ${before + 1}); ` +
          `one click refunded ${detail.refunds[0]?.amount} PLN in WooCommerce and issued correction ${correction?.id}`,
        channelResponse: { refunds, detail: detail.refunds, correction },
      });
    } finally {
      await ol.patch(`/connections/${wooId}`, { config: connection.config });
    }
  });
});
