/**
 * RMA E5 - a parcel on no list (#4624)
 *
 * At the receiving station a parcel arrives that no return announced. The
 * operator finds its order by order number, picks it, and OpenLinker records a
 * return of every line that order sold; the parcel then opens for checking
 * like any other. Runs against the `olrma` stack with `E2E_RMA=1`.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';

/** A PrestaShop order on the stack (PrestaShop order 8). */
const ORDER_NUMBER = process.env.E2E_RMA_UNKNOWN_ORDER ?? 'ZLMHTIVAM';

interface Detail {
  id: string;
  origin: string;
  internalOrderId: string | null;
  lines: Array<{ sku: string | null; quantityAdvised: number }>;
}

test.describe('RMA E5 parcel on no list', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E5 PrestaShop: an unannounced parcel is matched to its order and opened', async ({
    page,
    env,
  }, testInfo) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });

    await page.goto(`${env.webUrl}/returns/receive`);
    await page.locator('.rv-sw__pick').click();
    await page.getByRole('button', { name: 'Przyszła paczka, której nie ma na liście' }).click();
    await expect(
      page.getByRole('heading', { name: 'Do którego zamówienia należy paczka?' })
    ).toBeVisible();
    await page
      .getByRole('textbox', { name: 'Nazwisko, e-mail albo numer zamówienia' })
      .fill(ORDER_NUMBER);
    const hit = page.locator('.rv-hits li', { hasText: `#${ORDER_NUMBER}` });
    await expect(hit).toBeVisible({ timeout: 15_000 });
    await hit.getByRole('button', { name: 'Wybierz' }).click();

    await expect(page.locator('#rv-unit-name')).toBeVisible({ timeout: 30_000 });
    const returnId = new URL(page.url()).searchParams.get('return') ?? '';
    expect(returnId).toMatch(/^ol_return_/);
    const detail = await ol.get<Detail>(`/returns/${returnId}`);
    expect(detail.origin).toBe('operator_authored');
    expect(detail.internalOrderId).not.toBeNull();
    expect(detail.lines.length).toBeGreaterThan(0);

    await recordCell(page, testInfo, {
      feature: 'E5-receive-unknown',
      platform: 'prestashop',
      status: 'ok',
      note: `parcel on no list matched to order ${ORDER_NUMBER}: return ${returnId} recorded with ${detail.lines.length} line(s) and opened for checking`,
      channelResponse: { detail },
    });
  });
});
