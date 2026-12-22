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
import {
  ShopifyAdmin,
  shopifyAdminConfigFromEnv,
  shopifyFixturesFromEnv,
} from '../../src/api/shopify-admin';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { shopifyReturnInOl } from '../../src/support/rma-shopify-flow';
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
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('woocommerce');
    const connection = await ol.get<{ config: Record<string, unknown> }>(
      `/connections/${connectionId}`
    );
    await ol.patch(`/connections/${connectionId}`, {
      config: { ...connection.config, refundsEnabled: true },
    });

    try {
      const [orderId, total] = (
        await wp(
          "$p=wc_get_product_id_by_sku('WC-JEANS-S');$o=wc_create_order();$o->add_product(wc_get_product($p),1);" +
            "$o->set_billing_email('rma-e2e@example.com');$o->set_billing_first_name('Anna');$o->set_billing_last_name('Testowa');" +
            "$o->set_payment_method('bacs');$o->set_payment_method_title('Przelew bankowy');" +
            "$o->calculate_totals();$o->update_status('completed');echo $o->get_id().' '.$o->get_total();"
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

      // The money panel lives behind "Szczegóły i historia" on the rebuilt page.
      await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl&details=1`);
      await page
        .locator('.side-panel')
        .getByRole('button', { name: 'Zwróć pieniądze', exact: true })
        .click();
      await expect(
        page.getByText('OpenLinker zapisuje ten zwrot w WooCommerce.', { exact: false })
      ).toBeVisible();
      await page.getByLabel(/Zwrócona kwota/).fill(total);
      await page.getByRole('button', { name: 'Potwierdź zwrot pieniędzy' }).click();
      await expect(page.getByText(/Kanał odpowiedział: .*Przelew bankowy/).first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(
        page.getByText('Wysłane do kanału przez OpenLinker.', { exact: false }).first()
      ).toBeVisible();

      const inShop = (
        await wp(
          `$o=wc_get_order(${orderId});$r=$o->get_refunds();` +
            "echo count($r).'|'.($r?$r[0]->get_amount():'').'|'.($r?$r[0]->get_reason():'');"
        )
      ).trim();
      const [count, amount, reason] = inShop.split('|');
      expect(Number(count)).toBe(1);
      expect(Number(amount)).toBeCloseTo(Number(total), 2);
      expect(reason).toContain('[OL refund:');

      // Confirming again must not refund twice: the attempt is already claimed.
      const again = await ol.post(`/returns/${returnId}/refund`, {
        amount: total,
        currency: 'PLN',
        reason: 'withdrawal',
      });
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

  test('E2 Allegro: a refund confirmed in OpenLinker is sent to Allegro by returned line', async ({
    page,
    env,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('allegro');
    const connection = await ol.get<{ config: Record<string, unknown> }>(
      `/connections/${connectionId}`
    );

    // A buyer return from the 21.12 sandbox session whose line is tied to its order line.
    const list = await ol.get<{
      items: Array<{
        id: string;
        kind: string;
        internalOrderId: string | null;
        declinedAt: string | null;
      }>;
    }>(`/returns?limit=50&sourceConnectionId=${connectionId}`);
    let target: { returnId: string; amount: string } | undefined;
    for (const item of list.items) {
      // A complaint is settled by its own decision, never by this refund.
      if (item.kind !== 'return' || item.internalOrderId === null || item.declinedAt !== null)
        continue;
      const detail = await ol.get<{
        refunds: unknown[];
        lines: Array<{
          resolvedOrderLineId: string | null;
          quantityAdvised: number;
          moneyState: string;
        }>;
      }>(`/returns/${item.id}`);
      const line = detail.lines.find((l) => l.resolvedOrderLineId !== null);
      // A line the channel already settled (#3449) or one in doubt is no target:
      // OpenLinker rightly refuses a second refund there.
      if (
        detail.refunds.length > 0 ||
        line === undefined ||
        !['pending', 'not_refundable', 'denied'].includes(line.moneyState)
      )
        continue;
      const order = await ol.get<{
        paymentMethod: string | null;
        orderSnapshot: { items: Array<{ id: string; price: number }> };
      }>(`/orders/${item.internalOrderId}`);
      // Allegro refuses a refund of a cash-on-delivery order the buyer has not paid.
      if (order.paymentMethod !== 'online') continue;
      const price = order.orderSnapshot.items.find((i) => i.id === line.resolvedOrderLineId)?.price;
      if (price === undefined) continue;
      target = { returnId: item.id, amount: (price * line.quantityAdvised).toFixed(2) };
      break;
    }
    test.skip(
      target === undefined,
      'no Allegro return with a resolved line and no refund left on this stack'
    );
    const { returnId, amount } = target!;

    await ol.patch(`/connections/${connectionId}`, {
      config: { ...connection.config, refundsEnabled: true },
    });
    try {
      await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl&details=1`);
      await page
        .locator('.side-panel')
        .getByRole('button', { name: 'Zwróć pieniądze', exact: true })
        .click();
      await expect(
        page.getByText('OpenLinker wysyła ten zwrot do Allegro', { exact: false })
      ).toBeVisible();
      await page.getByLabel(/Zwrócona kwota/).fill(amount);
      await page.getByRole('button', { name: 'Potwierdź zwrot pieniędzy' }).click();
      const outcome = page
        .getByText(
          /Kanał odpowiedział: Allegro refund status|Zwrot pieniędzy wysłany do kanału|Kanał odmówił/
        )
        .first();
      await expect(outcome).toBeVisible({ timeout: 90_000 });
      const said = (await outcome.textContent()) ?? '';
      expect(said, 'Allegro must accept the refund, not refuse it').not.toContain('Kanał odmówił');

      const after = await ol.get<{ refunds: Array<{ amount: string; executedBy: string }> }>(
        `/returns/${returnId}`
      );
      expect(after.refunds).toEqual([expect.objectContaining({ executedBy: 'refund_executor' })]);

      await recordCell(page, testInfo, {
        feature: 'E2-refund-from-ol',
        platform: 'allegro',
        status: 'ok',
        note: `return ${returnId}: ${amount} PLN sent to Allegro by line; answer: ${said}`,
        channelResponse: said,
      });
    } finally {
      await ol.patch(`/connections/${connectionId}`, { config: connection.config });
    }
  });

  test('K1 Shopify: a refund sent from OpenLinker closes the Shopify return', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    const config = shopifyAdminConfigFromEnv();
    test.skip(config === null, 'SHOPIFY_* not set');
    const mug = shopifyFixturesFromEnv()?.mugVariant;
    test.skip(mug === undefined, 'SHOPIFY_E2E_*_GID fixtures not set (see shopifyFixturesFromEnv)');
    const shopify = new ShopifyAdmin(config!);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('shopify');
    const connection = await ol.get<{ config: Record<string, unknown> }>(
      `/connections/${connectionId}`
    );

    const { returnId } = await shopifyReturnInOl(ol, shopify, jobs, connectionId, mug!, '43.49');
    const detail = await ol.get<{ externalReturnId: string }>(`/returns/${returnId}`);
    const shopifyReturnGid = `gid://shopify/Return/${detail.externalReturnId}`;
    const approved = await ol.post(`/returns/${returnId}/authorize`, {});
    expect(approved.status, JSON.stringify(approved.body)).toBeLessThan(300);
    expect(await shopify.returnStatus(shopifyReturnGid)).toBe('OPEN');

    await ol.patch(`/connections/${connectionId}`, {
      config: { ...connection.config, refundsThroughShopify: true },
    });
    try {
      await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl&details=1`);
      await page
        .locator('.side-panel')
        .getByRole('button', { name: 'Zwróć pieniądze', exact: true })
        .click();
      await expect(
        page.getByText('OpenLinker wysyła ten zwrot do Shopify', { exact: false })
      ).toBeVisible();
      await page.getByLabel(/Zwrócona kwota/).fill('43.49');
      await page.getByRole('button', { name: 'Potwierdź zwrot pieniędzy' }).click();
      await expect(page.getByText('Zwrot pieniędzy wysłany do kanału.').first()).toBeVisible({
        timeout: 90_000,
      });

      const status = await ol.waitFor(
        'Shopify return closed',
        async () => {
          const now = await shopify.returnStatus(shopifyReturnGid);
          return now === 'CLOSED' ? now : undefined;
        },
        60_000
      );
      expect(status).toBe('CLOSED');

      await recordCell(page, testInfo, {
        feature: 'K1-close',
        platform: 'shopify',
        status: 'ok',
        note: `Shopify return ${detail.externalReturnId}: approved (OPEN), 43.49 refunded from OpenLinker, return CLOSED`,
        channelResponse: { shopifyStatus: status },
      });
    } finally {
      await ol.patch(`/connections/${connectionId}`, { config: connection.config });
    }
  });

  test('E2 Allegro: the commission claim is filed from the return page', async ({
    page,
    env,
  }, testInfo) => {
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const connectionId = await ol.connectionId('allegro');
    const list = await ol.get<{
      items: Array<{ id: string; internalOrderId: string | null; declinedAt: string | null }>;
    }>(`/returns?limit=50&sourceConnectionId=${connectionId}`);
    let returnId: string | undefined;
    for (const item of list.items) {
      if (item.internalOrderId === null || item.declinedAt !== null) continue;
      const detail = await ol.get<{
        commissionClaimSupported: boolean;
        lines: Array<{ resolvedOrderLineId: string | null; commissionClaimedAt: string | null }>;
      }>(`/returns/${item.id}`);
      if (
        detail.commissionClaimSupported &&
        detail.lines.some((l) => l.resolvedOrderLineId !== null)
      ) {
        returnId = item.id;
        break;
      }
    }
    test.skip(returnId === undefined, 'no Allegro return tied to an order line on this stack');

    await page.goto(`${env.webUrl}/returns/${returnId}?lang=pl&details=1`);
    const panel = page.getByTestId('return-commission-claim');
    await expect(panel).toBeVisible();
    const action = panel.getByRole('button', { name: 'Złóż wniosek o zwrot prowizji' });
    let said: string;
    if (await action.isVisible()) {
      await action.click();
      const toast = page
        .getByText(
          /Wniosek o zwrot prowizji złożony\.|Kanał odrzucił wniosek o zwrot prowizji|Nie wiadomo, czy wniosek/
        )
        .first();
      await expect(toast).toBeVisible({ timeout: 60_000 });
      said = (await toast.textContent()) ?? '';
    } else {
      said = 'claimed before';
    }
    expect(said, 'Allegro must answer, not leave the claim unknown').not.toContain('Nie wiadomo');

    const after = await ol.get<{
      lines: Array<{
        commissionClaimId: string | null;
        commissionClaimStatus: string | null;
        commissionClaimedAt: string | null;
      }>;
    }>(`/returns/${returnId}`);
    const claimed = after.lines.filter((l) => l.commissionClaimedAt !== null);
    expect(claimed.length).toBeGreaterThan(0);
    await recordCell(page, testInfo, {
      feature: 'E2-commission',
      platform: 'allegro',
      status: 'ok',
      note: `return ${returnId}: ${said}; claim ids: ${claimed.map((l) => l.commissionClaimId).join(', ')}`,
      channelResponse: { said, claimed },
    });
  });
});
