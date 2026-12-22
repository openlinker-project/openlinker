/**
 * RMA E5 - the buyer's return label (#4624)
 *
 * From the return page the operator buys a label the buyer drops at any
 * locker, addressed to the shop's receiving locker; the shipment is stored
 * with direction `return` and its PDF downloads. Runs against the `olrma`
 * stack with `E2E_RMA=1` and an InPost sandbox connection.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';
import { createShoperOrder } from '../../src/support/rma-shoper-flow';
import { findOrderByNumber } from '../../src/support/rma-shopify-flow';

interface ShipmentRow {
  id: string;
  direction?: string;
  status: string;
  providerShipmentId: string | null;
  paczkomatId: string | null;
}

test.describe('RMA E5 labels', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E5 InPost: a return label is bought from the return page', async ({
    page,
    env,
    jobs,
  }, testInfo) => {
    test.setTimeout(300_000);
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const shoperId = await ol.connectionId('shoper');
    const inpostId = await ol.connectionId('inpost');
    const points = await ol.get<
      Array<{ providerId: string }> | { items: Array<{ providerId: string }> }
    >(`/pickup-points?connectionId=${inpostId}&postalCode=11-036`);
    const point = (Array.isArray(points) ? points : points.items)[0]?.providerId;
    expect(point, 'a sandbox locker near 11-036').toBeTruthy();

    const shoperOrder = await createShoperOrder(1);
    const order = await ol.waitFor(`Shoper order ${shoperOrder} in OpenLinker`, async () => {
      await jobs.trigger({ connectionId: shoperId, jobType: 'marketplace.orders.poll' });
      return findOrderByNumber(ol, shoperId, shoperOrder);
    });
    const recorded = await ol.post<{ returnId: string }>('/returns/record', {
      internalOrderId: order.internalOrderId,
      sourceConnectionId: shoperId,
      lines: [
        {
          sku: process.env.E2E_RMA_SHOPER_SKU ?? 'SHO-SYLVECO',
          reason: 'other',
          quantityAdvised: 1,
        },
      ],
    });
    expect(recorded.status, JSON.stringify(recorded.body)).toBeLessThan(300);

    await page.goto(`${env.webUrl}/returns/${recorded.body.returnId}?lang=pl`);
    // An operator-recorded return starts as a request: accept it, then the
    // card waits for the parcel and offers the label.
    await page.getByRole('button', { name: 'Akceptuj' }).click();
    const confirm = page.getByRole('dialog').getByRole('button', { name: 'Zatwierdź' });
    await confirm.click();
    await page.getByRole('button', { name: 'Utwórz etykietę zwrotną' }).click({ timeout: 30_000 });
    await page.getByRole('combobox', { name: 'Przewoźnik' }).selectOption(inpostId);
    await page.getByPlaceholder('np. WAW01M').fill(point as string);
    await page.getByRole('button', { name: 'Utwórz etykietę', exact: true }).click();
    await expect(page.getByText('Etykieta zwrotna gotowa.')).toBeVisible({ timeout: 60_000 });

    const list = await ol.get<{ items: ShipmentRow[] }>(
      `/shipments?orderId=${order.internalOrderId}`
    );
    const label = list.items.find((s) => s.direction === 'return');
    expect(label?.status).toBe('generated');
    expect(label?.providerShipmentId).toBeTruthy();
    expect(label?.paczkomatId).toBe(point);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Pobierz etykietę (PDF)' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.pdf$/);

    await recordCell(page, testInfo, {
      feature: 'E5-return-label',
      platform: 'shoper',
      status: 'ok',
      note: `return ${recorded.body.returnId}: InPost return label ${label?.providerShipmentId} to locker ${point}, direction return, PDF downloaded`,
      channelResponse: { shipment: label },
    });
  });
});
