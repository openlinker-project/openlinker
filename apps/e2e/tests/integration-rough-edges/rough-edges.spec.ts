/**
 * Demo-prep rough edges (#4462) - before/after evidence on a real stack
 *
 * Four of the six items in #4462 change what the operator sees on an existing
 * screen. Each test drives that screen on a real stack (real API, real
 * database, a real ShipX sandbox call for the label) and writes a named
 * screenshot, so the same spec run against `main` and against the branch gives
 * a like-for-like before/after pair. The wizard item ("the catalogue did not
 * answer") is covered hermetically in `wizard-blockers`; the WooCommerce image
 * item has no screen and is covered by the adapter spec.
 *
 * `E2E_RE_BASELINE=1` captures only, without asserting the new behaviour: that
 * is the `main` run. Without it every test asserts what #4462 adds.
 *
 * Self-configuring: each test skips, naming the env var, when the stack lacks
 * the case it needs. The screenshots are Polish because the operators are.
 *
 * Mutations: the label test asks ShipX for a label to a locker that does not
 * exist (the carrier refuses, nothing is bought); the storefront test sets a
 * dead storefront URL on a PrestaShop connection and restores the original in
 * `finally`.
 *
 * @module tests/integration-rough-edges
 */
import type { Page, TestInfo } from '@playwright/test';

import { test, expect } from '../../src/fixtures/test';
import { buildPickupRecipient } from '../../src/support/shipments';

const BASELINE = process.env.E2E_RE_BASELINE === '1';
const LABEL_ORDER_ID = process.env.E2E_RE_LABEL_ORDER_ID?.trim();
const BAD_LOCKER = process.env.E2E_RE_BAD_LOCKER?.trim() || 'OPO05A';
const RECEIPT_ORDER_ID = process.env.E2E_RE_RECEIPT_ORDER_ID?.trim();
const PRESTASHOP_CONNECTION_ID = process.env.E2E_RE_PRESTASHOP_CONNECTION_ID?.trim();
/** A storefront nothing answers at: `.invalid` is reserved (RFC 2606) and never resolves. */
const DEAD_STOREFRONT = 'https://dead-storefront.invalid';

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const file = testInfo.outputPath(`${BASELINE ? 'before' : 'after'}-${name}.png`);
  await page.screenshot({ path: file });
  await testInfo.attach(name, { path: file, contentType: 'image/png' });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('openlinker.locale', 'pl'));
});

test.describe('demo-prep rough edges (#4462)', () => {
  test('a carrier-refused label keeps the refused fields after a reload', async ({
    page,
    api,
  }, testInfo) => {
    test.skip(!LABEL_ORDER_ID, 'set E2E_RE_LABEL_ORDER_ID to an order routed to InPost');
    const order = await api.orders.getById(LABEL_ORDER_ID!);
    const previous = (await api.shipments.listForOrder(LABEL_ORDER_ID!))[0];

    // ShipX refuses an unknown locker with `details.custom_attributes.target_point`.
    await api.shipments
      .generateLabel({
        sourceConnectionId: order.sourceConnectionId,
        sourceDeliveryMethodId: previous?.sourceDeliveryMethodId ?? undefined,
        orderId: order.internalOrderId,
        deliveryIntent: 'pickup_point',
        recipient: buildPickupRecipient(order),
        parcel: { template: 'small' },
        paczkomatId: BAD_LOCKER,
      })
      .catch(() => undefined);

    // A fresh page load is the point: the generate-label form showed the fields
    // already, the failed shipment did not keep them.
    await page.goto(`/orders/${LABEL_ORDER_ID}`);
    await page.getByRole('tab', { name: /Wysyłka i dokumenty/ }).click();
    const refused = page.getByText('Przewoźnik odrzucił etykietę').first();
    await expect(refused).toBeVisible();
    await refused.scrollIntoViewIfNeeded();
    if (!BASELINE) {
      // The carrier's own field list, under the translated sentence.
      await expect(page.getByRole('button', { name: /target_point/ })).toBeVisible();
    }
    await capture(page, testInfo, 'label');
  });

  for (const { path, heading, name } of [
    { path: '/products', heading: 'Produkty', name: 'products' },
    { path: '/orders', heading: 'Zamówienia', name: 'orders' },
  ]) {
    test(`the ${name} list offers "Synchronizuj teraz" under the header buttons`, async ({
      page,
    }, testInfo) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      // Let the page's entrance animation settle, or the shot comes out faded.
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);
      await capture(page, testInfo, `${name}-header`);
      if (BASELINE) return;
      await page.getByTestId(`${name}-sync-now`).click();
      // One source opens the dialog straight away, several open a menu first.
      const menuItem = page.getByRole('menuitem').first();
      if (await menuItem.isVisible().catch(() => false)) await menuItem.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.waitForTimeout(800);
      await capture(page, testInfo, `${name}-sync`);
    });
  }

  test('an unconfirmed receipt says OpenLinker may re-check it', async ({ page }, testInfo) => {
    test.skip(
      !RECEIPT_ORDER_ID,
      'set E2E_RE_RECEIPT_ORDER_ID to an order with an in-doubt fiscal receipt'
    );
    await page.goto(`/orders/${RECEIPT_ORDER_ID}`);
    await page.getByRole('tab', { name: /Wysyłka i dokumenty/ }).click();
    const check = page.getByRole('button', { name: 'Sprawdź u dostawcy' });
    await expect(check).toBeVisible();
    await check.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    if (!BASELINE) {
      await expect(
        page.getByText(/może też przez pewien czas sam sprawdzać go u dostawcy/)
      ).toBeVisible();
    }
    await capture(page, testInfo, 'receipt');
  });

  test('a storefront URL the module does not answer at is flagged after save', async ({
    page,
    api,
  }, testInfo) => {
    test.skip(
      !PRESTASHOP_CONNECTION_ID,
      'set E2E_RE_PRESTASHOP_CONNECTION_ID to a PrestaShop connection'
    );
    const original = await api.connections.getById(PRESTASHOP_CONNECTION_ID!);
    try {
      await page.goto(`/connections/${PRESTASHOP_CONNECTION_ID}/edit`);
      const field = page.getByLabel(/Adres URL witryny sklepu/);
      await field.fill(DEAD_STOREFRONT);
      await page.getByRole('button', { name: 'Zapisz zmiany' }).click();
      if (!BASELINE) {
        const warning = page.getByText(/Moduł OpenLinker nie odpowiada pod adresem/);
        await expect(warning).toBeVisible({ timeout: 20_000 });
        await warning.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      } else {
        // `main` leaves the form after saving; the connection page is the "before".
        await page.waitForTimeout(3000);
      }
      await capture(page, testInfo, 'storefront');
    } finally {
      await api.connections.update(PRESTASHOP_CONNECTION_ID!, {
        config: original.config ?? undefined,
      });
    }
  });
});
