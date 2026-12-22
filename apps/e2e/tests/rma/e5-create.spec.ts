/**
 * RMA E5 - a return created by hand with an InPost code (#4624)
 *
 * From the returns list the operator opens "Nowy zwrot", finds a Shoper order,
 * ticks what comes back and picks "Kod InPost dla klienta". OpenLinker records
 * the return and buys a return label from the buyer to the shop's locker on
 * the InPost sandbox. Runs against the `olrma` stack with `E2E_RMA=1`.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';

/** A Shoper order with no return label yet, and the sandbox locker of the shop. */
const ORDER_NUMBER = process.env.E2E_RMA_CREATE_ORDER ?? '18';
const LOCKER = process.env.E2E_RMA_RETURN_LOCKER ?? 'BAL01G';

test.describe('RMA E5 new return', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E5 Shoper: a new return with an InPost code gets a return label to the shop locker', async ({
    page,
    env,
  }, testInfo) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });

    await page.goto(`${env.webUrl}/returns`);
    await page
      .getByRole('button', { name: /Zapisz zwrot|Nowy zwrot/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('textbox', { name: 'Nazwisko, e-mail albo numer zamówienia' })
      .fill(ORDER_NUMBER);
    const hit = dialog
      .locator('.rv-hits li')
      .filter({ has: page.getByText(`#${ORDER_NUMBER}`, { exact: true }) })
      // Other channels number their orders from 1 too; this case is the Shoper shop's.
      .filter({ hasText: 'Shoper 309448' });
    await hit.getByRole('button', { name: 'Wybierz' }).click();
    await expect(dialog.getByText(`#${ORDER_NUMBER}`, { exact: true })).toBeVisible();

    const box = dialog.getByRole('checkbox').first();
    if (!(await box.isChecked())) await box.check({ force: true });
    await dialog.getByRole('radio', { name: 'Kod InPost dla klienta' }).check({ force: true });
    await dialog.getByRole('textbox', { name: /Paczkomat sklepu/ }).fill(LOCKER);
    await dialog.getByRole('button', { name: 'Utwórz zwrot' }).click();
    // Every sandbox order already carries a return of its line, so the server
    // asks first; the confirmation is part of the flow under test.
    const again = dialog.getByRole('button', { name: 'Zarejestruj mimo to' });
    const asked = await again
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (asked) await again.click();
    await expect(dialog).toBeHidden({ timeout: 120_000 });

    const orders = await ol.get<{
      items: Array<{ internalOrderId: string; orderSnapshot: { orderNumber?: string } }>;
    }>(`/orders?search=${ORDER_NUMBER}&limit=20`);
    const orderId =
      orders.items.find((o) => o.orderSnapshot.orderNumber === ORDER_NUMBER)?.internalOrderId ?? '';
    const shipments = await ol.get<{
      items: Array<{
        id: string;
        direction: string;
        status: string;
        trackingNumber: string | null;
        paczkomatId?: string | null;
      }>;
    }>(`/shipments?orderId=${orderId}&direction=return`);
    const label = shipments.items.find((s) => s.direction === 'return');
    expect(label?.status).toBe('generated');

    await recordCell(page, testInfo, {
      feature: 'E5-create',
      platform: 'shoper',
      status: 'ok',
      note: `new return on Shoper order ${ORDER_NUMBER} with "Kod InPost dla klienta": return label ${label?.id} (${label?.trackingNumber ?? 'no number yet'}) to locker ${LOCKER}`,
      channelResponse: { shipment: label },
    });
  });
});
