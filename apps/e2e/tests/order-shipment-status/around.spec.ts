/**
 * Bugs found while building the status, each one fixed (#4661)
 *
 * @module tests/order-shipment-status
 */
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage, WORD } from '../../src/pages/order-status.page';
import {
  clearOrderShipmentStatus,
  listInUnreachableChannel,
  orderIdOf,
  seedOrderShipmentStatus,
} from '../../src/support/order-shipment-status-seed';

test.describe('order and shipment status: around it', () => {
  test.beforeAll(() => seedOrderShipmentStatus());
  test.afterAll(clearOrderShipmentStatus);

  test('a return label is not the label of the order', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.openLabelCard(orderIdOf(1054));
    await expect(page.locator('main .word-badge').nth(1)).toHaveText(WORD.done);
    await expect(page.locator('.order-labels__row').first()).toContainText('Etykieta zwrotna');
  });

  test('the channel cannot be reached: the parcel is still sent, and the operator is told', async ({ page }) => {
    await listInUnreachableChannel(1058);
    const list = new OrderStatusPage(page);
    await list.openLabelCard(orderIdOf(1058));
    await page.locator('main').getByRole('button', { name: 'Oznacz jako nadaną' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Oznacz jako nadaną' }).click();
    await expect(page.locator('.toast__description', { hasText: 'Kanał sprzedaży nie przyjął jeszcze informacji o wysyłce.' })).toBeVisible();
    await expect(page.locator('main .word-badge').first()).toHaveText(WORD.sent);
  });

  test('?lang= sets the language and is no filter of the list', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.open('/orders?lang=pl&orderStatus=hold');
    await expect(list.rows).toHaveCount(3);
    let saved = '';
    // Answered here, so the shared stack keeps no view; it also shows where the refusal is written.
    await page.route('**/saved-views', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      saved = route.request().postData() ?? '';
      return route.fulfill({ status: 500, json: { statusCode: 500, message: 'e2e' } });
    });
    await page.getByRole('button', { name: 'Zapisz jako widok…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').first().fill('e2e');
    const save = dialog.getByRole('button', { name: /^Zapisz/ });
    await save.click();
    const alert = dialog.getByText('Nie udało się zapisać widoku.');
    await expect(alert).toBeVisible();
    expect(saved).toContain('orderStatus');
    expect(saved).not.toContain('lang');
    const [text, button] = [(await alert.boundingBox())!, (await save.boundingBox())!];
    expect(text.y + text.height).toBeLessThanOrEqual(button.y);
  });

  test.describe('touch', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a tap keeps the explanation open, the next one closes it', async ({ page }) => {
      await new OrderStatusPage(page).open('/orders');
      const mark = page.locator('main .orders-amount:visible').first();
      await mark.scrollIntoViewIfNeeded();
      await mark.tap();
      await page.waitForTimeout(600);
      await expect(page.locator('.popover-on-hover')).toBeVisible();
      await mark.tap();
      await expect(page.locator('.popover-on-hover')).toHaveCount(0);
    });
  });
});
