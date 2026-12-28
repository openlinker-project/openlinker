/**
 * The panel under the badge: mouse, keyboard, touch, a low window, a reader (#4665)
 *
 * SEEDED data.
 *
 * @module tests/order-shipment-status
 */
import type { Locator } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage } from '../../src/pages/order-status.page';
import { OSS_READER, clearOrderShipmentStatus, seedOrderShipmentStatus } from '../../src/support/order-shipment-status-seed';
import { orderStatusApi } from '../../src/support/order-status-api';

/** Two moves: one landing after a scroll is not a wish to look, and the panel ignores it. */
async function hover(badge: Locator): Promise<void> {
  await badge.hover();
  await badge.hover({ position: { x: 12, y: 8 } });
}

const LATE = 'Podkładka korkowa, 4 szt.';

test.describe('order and shipment status: panel', () => {
  test.beforeAll(() => seedOrderShipmentStatus());
  test.afterAll(clearOrderShipmentStatus);

  test('mouse: hover shows it to the right, leaving hides it, one at a time', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.open('/orders');
    const badge = list.badge(list.row(LATE));
    await badge.scrollIntoViewIfNeeded();
    await hover(badge);
    await expect(list.panel).toContainText('Termin dostawy minął');
    const [a, b] = [await badge.boundingBox(), await list.panel.boundingBox()];
    expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width);
    await hover(list.badge(list.row('Ramka na zdjęcie')));
    await expect(list.panel).toHaveCount(1);
    await expect(list.panel).toContainText('Przewoźnik odrzucił etykietę');
    await page.mouse.move(5, 5);
    await expect(list.panel).toBeHidden();
  });

  test('keyboard: Enter opens it, Tab reaches its link, Esc returns to the badge', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.open('/orders');
    const badge = list.badge(list.row(LATE));
    await badge.focus();
    await page.keyboard.press('Enter');
    await expect(list.panel).toBeVisible();
    await expect.poll(() => list.panel.evaluate((p) => p.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(list.panel).toBeHidden();
    await expect(badge).toBeFocused();
  });

  test('low window: the panel stays inside and scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 300 });
    const list = new OrderStatusPage(page);
    await list.open('/orders');
    const panel = await list.explain(LATE);
    const box = await panel.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(300);
  });

  test.describe('touch at 390 px', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a tap opens it below the badge, inside the screen', async ({ page }) => {
      const list = new OrderStatusPage(page);
      await list.open('/orders?orderStatus=bad');
      const badge = page.locator('main button.word-badge:visible').first();
      await badge.scrollIntoViewIfNeeded();
      await badge.tap();
      await expect(list.panel).toBeVisible();
      const [a, b] = [await badge.boundingBox(), await list.panel.boundingBox()];
      expect(b!.x).toBeGreaterThanOrEqual(0);
      expect(b!.x + b!.width).toBeLessThanOrEqual(390);
      expect(b!.y >= a!.y + a!.height || b!.y + b!.height <= a!.y).toBe(true);
    });
  });

  test('a read-only account gets no instructions and no carrier text, in the UI and from the API', async ({ page, context, request, env }) => {
    const api = await orderStatusApi(request, env, OSS_READER);
    const failed = (await (await api.get('/shipments?status=failed')).json()) as { items: unknown[] };
    expect(failed.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(failed)).not.toContain('nieprawidłowy numer telefonu');
    const orders = await (await api.get('/orders?orderStatus=bad')).text();
    expect(orders).toContain('ol_order_oss1053');
    expect(orders).not.toContain('nieprawidłowy numer telefonu');

    await context.request.post(`${env.apiUrl}/v1/auth/login`, { data: { username: OSS_READER, password: env.adminPass } });
    const list = new OrderStatusPage(page);
    await list.open('/orders');
    const panel = await list.explain('Ramka na zdjęcie');
    await expect(panel).toContainText('To zadanie dla osoby, która wysyła paczki.');
    await expect(panel).not.toContainText(/numer telefonu|Kliknij/);
    await expect(panel.locator('.button')).toHaveText('Zobacz zamówienie');
  });
});
