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
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { PrestashopWebserviceClient } from '../../src/api/prestashop-webservice';
import { createPsReturn, waitForPsReturn } from '../../src/support/rma-ps-flow';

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
    const lineId = fresh.lines[0]?.id ?? '';
    const received = await ol.post(`/returns/${returnId}/lines/${lineId}/receive`, { quantity: 1 });
    expect(received.status, JSON.stringify(received.body)).toBeLessThan(300);
    const ret = await ol.get<Detail>(`/returns/${returnId}`);

    await page.goto(`${env.webUrl}/returns/${ret.id}?lang=pl`);
    await page.getByRole('radio', { name: 'Wymiana' }).click({ force: true });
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
});
