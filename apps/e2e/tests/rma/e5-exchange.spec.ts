/**
 * RMA E5 - exchange (#4624)
 *
 * A received PrestaShop return is settled as an exchange: the operator picks
 * the replacement in the settle card and OpenLinker creates it as a new,
 * paid order in PrestaShop through the shop's ordinary order create. The
 * PrestaShop orders poll then reads that order back, which is the proof it
 * exists in the shop. Runs against the `olrma` stack with `E2E_RMA=1` and
 * OrderProcessorManager enabled on the PrestaShop connection.
 *
 * @module apps/e2e/tests/rma
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { PrestashopWebserviceClient } from '../../src/api/prestashop-webservice';
import { createPsReturn, waitForPsReturn } from '../../src/support/rma-ps-flow';
import { ShopifyAdmin, shopifyAdminConfigFromEnv } from '../../src/api/shopify-admin';

interface Detail {
  id: string;
  internalOrderId: string | null;
  exchange: { connectionId: string; externalOrderId: string | null } | null;
  refunds: unknown[];
  lines: Array<{ id: string; quantityReceived: number }>;
}

test.describe('RMA E5 exchange', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E5 PrestaShop: an exchange creates a paid replacement order in the shop', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    test.setTimeout(300_000);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const psId = await ol.connectionId('prestashop');
    // A fresh return on PrestaShop order 8 (the mug, 60,27 zł gross), received:
    // the swap below is a cheaper soap, so the difference has room to refund.
    const ps = await createPsReturn(Number(process.env.E2E_RMA_PS_EXCHANGE_ORDER ?? 8), 1);
    const returnId = await waitForPsReturn(ol, jobs, psId, ps.id);
    const fresh = await ol.get<Detail>(`/returns/${returnId}`);
    // Every run refunds part of the same sandbox order. Once earlier runs used up
    // its total, OpenLinker rightly refuses the difference (refund_ceiling_exceeded).
    const order = await ol.get<{ orderSnapshot: { totals: { total: number } } }>(
      `/orders/${fresh.internalOrderId}`
    );
    const earlier = await ol.get<Array<{ amount: string }>>(
      `/orders/${fresh.internalOrderId}/refunds`
    );
    const headroom =
      order.orderSnapshot.totals.total - earlier.reduce((n, r) => n + Number(r.amount), 0);
    test.skip(
      headroom < 31.27,
      `order ${fresh.internalOrderId} has ${headroom.toFixed(2)} PLN left to refund on this stack; the exchange needs a fresh order`
    );
    const lineId = fresh.lines[0]?.id ?? '';
    const received = await ol.post(`/returns/${returnId}/lines/${lineId}/receive`, { quantity: 1 });
    expect(received.status, JSON.stringify(received.body)).toBeLessThan(300);
    const ret = await ol.get<Detail>(`/returns/${returnId}`);

    await page.goto(`${env.webUrl}/returns/${ret.id}?lang=pl`);
    await page.getByRole('radio', { name: 'Wymiana' }).click({ force: true });
    await chooseShopIfAsked(page, 'PrestaShop');
    await page.getByRole('textbox', { name: 'Dodaj produkt do wymiany' }).fill('Soap');
    await page.getByRole('listbox', { name: 'Produkty' }).getByRole('option').first().click();
    const variant = page.getByRole('listbox', { name: 'Warianty' }).getByRole('option').first();
    await variant.waitFor({ timeout: 10_000 });
    await variant.click();
    await page.getByRole('button', { name: /Utwórz wymianę i zwróć/ }).click();
    const toast = page.getByText(/Wymiana utworzona: zamówienie (\S+)\./).first();
    await expect(toast).toBeVisible({ timeout: 90_000 });
    const said = (await toast.textContent()) ?? '';

    const after = await ol.get<Detail>(`/returns/${ret.id}`);
    expect(after.exchange?.connectionId).toBe(psId);
    const psOrderId = after.exchange?.externalOrderId ?? '';
    expect(psOrderId).not.toBe('');

    // The order in PrestaShop itself, read over its webservice (OpenLinker
    // skips orders it created there, so its own poll cannot read it back).
    const psUrl = process.env.E2E_PS_URL;
    const psKey = process.env.E2E_PS_KEY;
    test.skip(!psUrl || !psKey, 'E2E_PS_URL / E2E_PS_KEY not set');
    const psOrder = await new PrestashopWebserviceClient({
      baseUrl: psUrl as string,
      apiKey: psKey as string,
    }).getOrder(psOrderId);
    expect(psOrder.rows[0]?.productReference).toBe('OL-SOAP-NATURAL-LAV');
    expect(psOrder.rows[0]?.productQuantity).toBe(1);
    expect(Number(psOrder.totalPaidTaxIncl)).toBeCloseTo(29, 2);
    const view = await ol.get<{ lines: Array<{ id: string; unitPriceGross: number | null }> }>(
      `/returns/${ret.id}/receive-view`
    );
    const goods = ret.lines.reduce(
      (n, l) =>
        n + (view.lines.find((v) => v.id === l.id)?.unitPriceGross ?? 0) * l.quantityReceived,
      0
    );
    const difference = Math.round((goods - 29) * 100) / 100;
    const refund = await ol.waitFor(`the ${difference} difference refunded`, async () => {
      const r = await ol.get<{ refunds: Array<{ amount: string }> }>(`/returns/${ret.id}`);
      return r.refunds.find((x) => Math.abs(Number(x.amount) - difference) < 0.01);
    });
    await recordCell(page, testInfo, {
      feature: 'E5-exchange',
      platform: 'prestashop',
      status: 'ok',
      note: `return ${ret.id}: exchange created PrestaShop order ${psOrderId} (${psOrder.reference}): soap Lavender x1, paid ${psOrder.totalPaidTaxIncl}; the ${refund.amount} difference recorded as a refund`,
      channelResponse: { said, exchange: after.exchange, psOrder },
    });
  });

  test('E5 Shopify: an exchange creates a paid replacement order in Shopify', async ({
    page,
    env,
  }, testInfo) => {
    test.setTimeout(300_000);
    const config = shopifyAdminConfigFromEnv();
    test.skip(config === null, 'SHOPIFY_* not set');
    const shopify = new ShopifyAdmin(config as NonNullable<typeof config>);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const shopId = await ol.connectionId('shopify');
    const conn = await ol.get<{ enabledCapabilities: string[] }>(`/connections/${shopId}`);
    const before = conn.enabledCapabilities;

    const list = await ol.get<{ items: Array<{ id: string }> }>(
      `/returns?limit=100&sourceConnectionId=${shopId}`
    );
    let ret: Detail | undefined;
    for (const item of list.items) {
      const d = await ol.get<Detail>(`/returns/${item.id}`);
      if (
        d.internalOrderId === null ||
        d.exchange !== null ||
        d.refunds.length > 0 ||
        !d.lines.some((l) => l.quantityReceived > 0)
      )
        continue;
      if ((await ol.get<unknown[]>(`/orders/${d.internalOrderId}/refunds`)).length > 0) continue;
      const view = await ol.get<{ lines: Array<{ unitPriceGross: number | null }> }>(
        `/returns/${d.id}/receive-view`
      );
      if (view.lines.every((l) => l.unitPriceGross !== null)) {
        ret = d;
        break;
      }
    }
    test.skip(ret === undefined, 'no received Shopify return left to exchange');
    const target = ret as Detail;

    // The replacement order is created in Shopify by its order create; the
    // stack runs Shopify as a source only, so the capability is on for this test.
    if (!before.includes('OrderProcessorManager')) {
      await ol.patch(`/connections/${shopId}`, {
        enabledCapabilities: [...before, 'OrderProcessorManager'],
      });
    }
    try {
      await page.goto(`${env.webUrl}/returns/${target.id}?lang=pl`);
      await page.getByRole('radio', { name: 'Wymiana' }).click({ force: true });
      await chooseShopIfAsked(page, 'Shopify');
      await page
        .getByRole('textbox', { name: 'Dodaj produkt do wymiany' })
        .fill('OL Bulk Item 0810');
      await page.getByRole('listbox', { name: 'Produkty' }).getByRole('option').first().click();
      await page.getByRole('button', { name: /Utwórz wymianę/ }).click();
      const toast = page.getByText(/Wymiana utworzona: zamówienie (\S+)\./).first();
      await expect(toast).toBeVisible({ timeout: 90_000 });

      const after = await ol.get<Detail>(`/returns/${target.id}`);
      expect(after.exchange?.connectionId).toBe(shopId);
      const orderId = after.exchange?.externalOrderId ?? '';
      const read = await shopify.graphql<{
        order: {
          name: string;
          displayFinancialStatus: string;
          totalPriceSet: { shopMoney: { amount: string } };
          lineItems: { nodes: Array<{ sku: string | null; quantity: number }> };
        } | null;
      }>(
        `query($id: ID!) { order(id: $id) { name displayFinancialStatus totalPriceSet { shopMoney { amount } } lineItems(first: 5) { nodes { sku quantity } } } }`,
        { id: `gid://shopify/Order/${orderId}` }
      );
      expect(read.order?.lineItems.nodes[0]).toMatchObject({ sku: 'OL-BULK-0810', quantity: 1 });
      expect(read.order?.displayFinancialStatus).toBe('PAID');
      await recordCell(page, testInfo, {
        feature: 'E5-exchange',
        platform: 'shopify',
        status: 'ok',
        note: `return ${target.id}: exchange created Shopify order ${read.order?.name} (${orderId}), OL-BULK-0810 x1, ${read.order?.displayFinancialStatus} ${read.order?.totalPriceSet.shopMoney.amount}`,
        channelResponse: { exchange: after.exchange, order: read.order },
      });
    } finally {
      if (!before.includes('OrderProcessorManager')) {
        await ol.patch(`/connections/${shopId}`, { enabledCapabilities: before });
      }
    }
  });
});

/** With more than one shop able to take orders, the settle card asks which one. */
async function chooseShopIfAsked(page: Page, name: string): Promise<void> {
  const select = page.getByRole('combobox', {
    name: 'Sklep, w którym powstanie zamówienie wymiany',
  });
  if (!(await select.isVisible().catch(() => false))) return;
  const value = await select.locator('option', { hasText: name }).first().getAttribute('value');
  await select.selectOption(value ?? '');
}
