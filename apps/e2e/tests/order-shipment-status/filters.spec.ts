/**
 * Status filter, counters, views and old links (#4664, #4666)
 *
 * SEEDED data. Needs a database without other orders: the counters are
 * compared with the rows of the whole list.
 *
 * @module tests/order-shipment-status
 */
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage, WORD } from '../../src/pages/order-status.page';
import { SCENARIOS, clearOrderShipmentStatus, seedOrderShipmentStatus, type StatusKind } from '../../src/support/order-shipment-status-seed';
import { orderStatusApi } from '../../src/support/order-status-api';

const KINDS = Object.keys(WORD) as StatusKind[];

test.describe('order and shipment status: filters', () => {
  test.beforeAll(() => seedOrderShipmentStatus());
  test.afterAll(clearOrderShipmentStatus);

  test('each of the six counters equals the rows it opens, and they add up to all orders', async ({ page }) => {
    const list = new OrderStatusPage(page);
    let sum = 0;
    for (const kind of KINDS) {
      await list.open('/orders');
      const choice = (await list.statusFilter()).locator('label').filter({ hasText: WORD[kind] });
      const shown = Number((await choice.innerText()).match(/\d+/)?.[0]);
      expect(shown, WORD[kind]).toBe(SCENARIOS.filter((s) => s.order === kind).length);
      await choice.click();
      await expect(page).toHaveURL(new RegExp(`orderStatus=${kind}`));
      await page.keyboard.press('Escape');
      await expect(list.rows).toHaveCount(shown);
      await expect(page.locator(`main tbody .word-badge--${kind}`)).toHaveCount(shown);
      sum += shown;
    }
    expect(sum).toBe(SCENARIOS.length);
  });

  test('the shipment counters add up to all parcels, return label included', async ({ request, env }) => {
    const api = await orderStatusApi(request, env);
    const { total, byView, toSend } = (await (await api.get('/shipments/summary')).json()) as {
      total: number; byView: Record<string, number>; toSend: number;
    };
    expect(total).toBe(17);
    expect(Object.values(byView).reduce((a, b) => a + b, 0)).toBe(total);
    for (const [view, count] of Object.entries(byView)) {
      const { total: rows } = (await (await api.get(`/shipments?status=${view}`)).json()) as { total: number };
      expect(rows, view).toBe(count);
    }
    // Three outbound labels waiting and one unfinished parcel; the return label is the buyer's to send.
    expect(toSend).toBe(4);
  });

  test('"Wyczyść wszystko" also clears the search', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.open('/orders?orderStatus=todo&search=marta');
    await expect(list.rows).toHaveCount(1);
    await page.getByRole('button', { name: 'Wyczyść wszystko' }).click();
    await expect(list.rows).toHaveCount(SCENARIOS.length);
    await expect(page).not.toHaveURL(/orderStatus|search=/);
    await expect(page.getByRole('searchbox', { name: /zamówie/i })).toHaveValue('');
  });

  for (const [query, rows] of [
    ['phase=cancelled', 2],
    ['fulfillmentState=delivered', 1],
    ['health=awaiting_mapping', 1],
  ] as const) {
    test(`an old link still filters: ${query}`, async ({ page }) => {
      const list = new OrderStatusPage(page);
      await list.open(`/orders?${query}`);
      await expect(list.rows).toHaveCount(rows);
    });
  }

  test('a view saved with the status filter opens again after a reload, with no repair banner', async ({ page, request, env }) => {
    const list = new OrderStatusPage(page);
    const name = `e2e status ${Date.now()}`;
    await list.open('/orders?orderStatus=hold');
    await page.getByRole('button', { name: 'Zapisz jako widok…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').first().fill(name);
    await dialog.getByRole('button', { name: /^Zapisz/ }).click();
    await expect(page).toHaveURL(/view=/);
    try {
      await page.reload();
      await expect(list.rows).toHaveCount(3);
      await expect(page.locator('main tbody .word-badge--hold')).toHaveCount(3);
      await expect(page.getByText(/nie są już dostępne|został naprawiony|usunięto z widoku/i)).toHaveCount(0);
    } finally {
      const id = new URL(page.url()).searchParams.get('view');
      if (id) await (await orderStatusApi(request, env)).delete(`/saved-views/${id}`);
    }
  });
});
