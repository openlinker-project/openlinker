/**
 * RMA E2 - money (#4624)
 *
 * A refund confirmed in OpenLinker goes to the channel when the connection
 * opted in (`config.refundsEnabled`), and comes back with the channel's own
 * answer. Runs against the `olrma` stack with `E2E_RMA=1`.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { wooOrderInOl, wp } from '../../src/support/rma-woo-flow';

const RMA = process.env.E2E_RMA === '1';

test.describe('RMA E2 money (#4624)', () => {
  test.skip(!RMA, 'needs the olrma sandbox stack (E2E_RMA=1)');
  test.describe.configure({ mode: 'serial', timeout: 900_000 });

  test('E2 WooCommerce: a refund confirmed in OpenLinker is created in the shop', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, { user: env.adminUser, pass: env.adminPass });
    const connectionId = await ol.connectionId('woocommerce');
    const connection = await ol.get<{ config: Record<string, unknown> }>(`/connections/${connectionId}`);
    await ol.patch(`/connections/${connectionId}`, { config: { ...connection.config, refundsEnabled: true } });

    try {
      const [orderId, total] = (
        await wp(
          "$p=wc_get_product_id_by_sku('WC-JEANS-S');$o=wc_create_order();$o->add_product(wc_get_product($p),1);" +
            "$o->set_billing_email('rma-e2e@example.com');$o->set_billing_first_name('Anna');$o->set_billing_last_name('Testowa');" +
            "$o->set_payment_method('bacs');$o->set_payment_method_title('Przelew bankowy');" +
            "$o->calculate_totals();$o->update_status('completed');echo $o->get_id().' '.$o->get_total();",
        )
      )
        .trim()
        .split(' ');
      const internalOrderId = await wooOrderInOl(ol, jobs, connectionId, orderId);

      const recorded = await ol.post<{ returnId: string }>('/returns/record', {
        internalOrderId,
        sourceConnectionId: connectionId,
        lines: [{ sku: 'WC-JEANS-S', reason: 'withdrawal', quantityAdvised: 1 }],
      });
      expect(recorded.status, JSON.stringify(recorded.body)).toBeLessThan(300);
      const returnId = recorded.body.returnId;

      await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl`);
      await page.getByRole('button', { name: 'Potwierdź zwrot środków' }).click();
      await expect(page.getByText('OpenLinker zapisuje ten zwrot w WooCommerce.', { exact: false })).toBeVisible();
      await page.getByLabel(/Zwrócona kwota/).fill(total);
      await page.getByRole('button', { name: 'Potwierdź zwrot pieniędzy' }).click();
      await expect(page.getByText(/Kanał odpowiedział: .*Przelew bankowy/).first()).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText('Wysłane do kanału przez OpenLinker.', { exact: false })).toBeVisible();

      const inShop = (
        await wp(
          `$o=wc_get_order(${orderId});$r=$o->get_refunds();` +
            "echo count($r).'|'.($r?$r[0]->get_amount():'').'|'.($r?$r[0]->get_reason():'');",
        )
      ).trim();
      const [count, amount, reason] = inShop.split('|');
      expect(Number(count)).toBe(1);
      expect(Number(amount)).toBeCloseTo(Number(total), 2);
      expect(reason).toContain('[OL refund:');

      // Confirming again must not refund twice: the attempt is already claimed.
      const again = await ol.post(`/returns/${returnId}/refund`, { amount: total, currency: 'PLN', reason: 'withdrawal' });
      expect(again.status).toBe(409);
      const after = (await wp(`echo count(wc_get_order(${orderId})->get_refunds());`)).trim();
      expect(after).toBe('1');

      await recordCell(page, testInfo, {
        feature: 'E2-refund-from-ol',
        platform: 'woocommerce',
        status: 'ok',
        note: `WC order ${orderId} (bank transfer), refund ${total} confirmed in OpenLinker: one refund in the shop, a second confirm answers 409`,
        channelResponse: inShop,
      });
    } finally {
      await ol.patch(`/connections/${connectionId}`, { config: connection.config });
    }
  });
});
