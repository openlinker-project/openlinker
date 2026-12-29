/**
 * UI cleanup: the orders list (15.12 brainstorm)
 *
 * The order cell leads with the first product; clicking it opens a menu with
 * the order reference (copy writes the internal id), the products and an open
 * link. The total carries the payment: yellow when unpaid, violet for cash on
 * delivery, neutral when paid, with the detail on hover. "Placed" is relative
 * with both dates on hover. Sync now sits next to Export and Refresh is gone.
 *
 * READ-ONLY.
 *
 * @module tests/ui-cleanup
 */
import { test, expect } from '../../src/fixtures/test';
import { gotoWhenAppMounted } from '../../src/support/navigation';

test.describe('ui cleanup: orders list', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
  });

  test('header: Sync now next to Export, no Refresh', async ({ page }) => {
    await gotoWhenAppMounted(page, '/orders');
    const main = page.getByRole('main');
    await expect(main.getByRole('button', { name: 'Export' }).first()).toBeVisible();
    await expect(main.getByRole('button', { name: /Sync now/ }).first()).toBeVisible();
    await expect(main.getByRole('button', { name: /^Refresh/ })).toHaveCount(0);
    const exp = await main.getByRole('button', { name: 'Export' }).first().boundingBox();
    const sync = await main.getByRole('button', { name: /Sync now/ }).first().boundingBox();
    expect(Math.abs((exp?.y ?? 0) - (sync?.y ?? 100))).toBeLessThan(8);
  });

  test('the products menu shows the order reference, the lines and an open link', async ({ page }) => {
    await gotoWhenAppMounted(page, '/orders');
    const trigger = page.locator('.orders-items-trigger').first();
    await expect(trigger).toBeVisible();
    await trigger.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(/Products · \d+ pcs/);
    await expect(menu.locator('.copy-pill')).toHaveCount(1);
    await menu.getByRole('menuitem', { name: 'Open order' }).click();
    await expect(page).toHaveURL(/\/orders\/[^/?]+$/);
  });

  test('the total is yellow when unpaid and says why on hover; no payment badge', async ({ page }) => {
    await gotoWhenAppMounted(page, '/orders');
    const unpaid = page.locator('.orders-amount[data-tone="warning"]').first();
    await expect(unpaid).toBeVisible();
    await unpaid.hover();
    await expect(page.getByText('Shipping waits until the buyer pays.')).toBeVisible();
    await expect(page.getByRole('main').getByText('Awaiting payment', { exact: true }).filter({ visible: true })).toHaveCount(0);
  });

  test('a cash-on-delivery total is violet and says the courier collects it', async ({ page }) => {
    await gotoWhenAppMounted(page, '/orders');
    await page.getByRole('main').getByRole('searchbox').first().fill('d7c088c0-f279-11f1-b824-356a0a55628e');
    const cod = page.locator('.orders-amount[data-tone="review"]').first();
    await expect(cod).toBeVisible({ timeout: 15000 });
    await cod.hover();
    await expect(page.getByText(/The courier collects .+ on delivery\. You can ship it\./)).toBeVisible();
  });

  test('placed is relative, with both dates on hover', async ({ page }) => {
    await gotoWhenAppMounted(page, '/orders');
    const when = page.locator('.orders-when').first();
    await expect(when).toHaveText(/ago|ago$/);
    await when.hover();
    await expect(page.getByText('Placed in the channel')).toBeVisible();
  });
});
