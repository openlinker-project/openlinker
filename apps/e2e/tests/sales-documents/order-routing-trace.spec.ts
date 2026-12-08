/**
 * Sales documents per channel: the order page's routing trace, round 11 (#4492)
 *
 * The "#zamowienie" page of the round-11 mockup (`docs/plans/mockups/sales-documents-per-channel.html`)
 * against the real order page: under the sales-document card, who issues the document and when
 * ("do wystawienia" with "Czeka, aż wystawisz ją ręcznie.", on its own once paid), the issued
 * document compared with today's rules, and a held order in one of its two states, each with its
 * own fix:
 *
 *   - "Reguły się pokrywają": the colliding rules, and "Popraw regułę", which opens the composer on
 *     one of them with the other marked ("?rule=&hl=");
 *   - "Brak ustawienia": "Ustaw pozostałe zamówienia z <kraj>", which opens the country's last row
 *     ("?lastRow=1"), or "Ustaw pozostałe kraje" when the rest of the world is what holds it.
 *
 * FIXTURE: `seedSalesDocumentChannelFixture`.
 *
 * @module tests/sales-documents
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import {
  provisionViewer,
  seedBrowserSession,
  sweepProvisionedAccounts,
} from '../../src/support/access-control';
import {
  CHANNEL_SEED_CONNECTIONS,
  CHANNEL_SEED_ORDERS,
  seedSalesDocumentChannelFixture,
} from '../../src/support/sales-document-channel-seed';
import { DESKTOP, PATHS, PHONE, capture, setTheme, usePolish } from './per-channel.helpers';

const C = CHANNEL_SEED_CONNECTIONS;
const O = CHANNEL_SEED_ORDERS;

const section = (page: Page): Locator => page.getByTestId('sales-document-routing-trace');

test.describe('sales documents per channel: the order page trace (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeEach(async ({ page }) => {
    await seedSalesDocumentChannelFixture();
    await usePolish(page);
  });

  test('two rules at once: the order names both and "Popraw regułę" opens the composer with the other marked [order=held-two]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.order(O.skHeldTwo.id));
    const trace = section(page);
    await expect(trace).toContainText('Zamówienie wstrzymane');
    await expect(trace).toContainText('Reguły się pokrywają');
    await expect(trace).toContainText(
      'Pasują 2 reguły naraz, więc żadna nie wybiera dokumentu. Zmień jedną z nich.'
    );
    await expect(trace.locator('.sd-clash li')).toHaveCount(2);
    const fix = trace.getByRole('link', { name: 'Popraw regułę' });
    await expect(fix).toHaveAttribute(
      'href',
      /\/settings\/sales-documents\?country=SK&rule=[^&]+&hl=[^&]+/
    );
    await capture(page, testInfo, 'order-held-two-rules');
    await fix.click();
    const composer = page.getByRole('dialog', { name: /Edytuj regułę|Edytuj szkic/ });
    await expect(composer).toBeVisible();
    await expect(composer.getByText('ta reguła zatrzymała zamówienie')).toBeVisible();
  });

  test('"Dlaczego wstrzymane" opens the trace of the two rules, the other channel in one line', async ({
    page,
  }) => {
    await page.goto(PATHS.order(O.skHeldTwo.id));
    const trace = section(page);
    await trace.getByRole('button', { name: 'Dlaczego wstrzymane' }).click();
    await expect(trace).toContainText('Wstrzymane: reguły się pokrywają');
    await expect(trace).toContainText('1 reguła dotyczy innych kanałów.');
    await expect(trace).toContainText('pominięte, bo reguły się pokrywają');
  });

  test('held on the country\'s last row: "Ustaw pozostałe zamówienia z Litwy" opens that row [order=held-none]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.order(O.ltHeld.id));
    const trace = section(page);
    await expect(trace).toContainText('Brak ustawienia');
    await expect(trace).toContainText(
      'Żadna reguła nie pasuje, a pozostałe zamówienia z Litwy są ustawione na „wstrzymaj”.'
    );
    const fix = trace.getByRole('link', { name: 'Ustaw pozostałe zamówienia z Litwy' });
    await expect(fix).toHaveAttribute('href', '/settings/sales-documents?country=LT&lastRow=1');
    await capture(page, testInfo, 'order-held-no-setting');
    await fix.click();
    await expect(page.locator('#sd-fallback')).toHaveClass(/is-open/);
  });

  test('held by the rest of the world: the fix names it [order=held-world]', async ({ page }) => {
    await page.goto(PATHS.order(O.huWorld.id));
    const trace = section(page);
    await expect(trace).toContainText('Żadna reguła nie pasuje, a pozostałe kraje są wstrzymane.');
    await expect(trace.getByRole('link', { name: 'Ustaw pozostałe kraje' })).toBeVisible();
    await trace.getByRole('button', { name: 'Dlaczego wstrzymane' }).click();
    await expect(trace).toContainText('brak dokumentu, wstrzymane');
  });

  test('an invoice issued by hand says who issues it and that it waits for you [order=manual]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.order(O.skManual.id));
    const trace = section(page);
    await expect(trace).toContainText('Wystawi');
    await expect(trace).toContainText(C.invoices.name);
    await expect(trace).toContainText('do wystawienia');
    await expect(trace).toContainText('Czeka, aż wystawisz ją ręcznie.');
    await expect(trace.locator('.sd-doccard__who .sd-logo--prov')).toHaveCount(1);
    await capture(page, testInfo, 'order-manual');
  });

  test('a receipt issued once paid says so on its tag [order=auto]', async ({ page }) => {
    await page.goto(PATHS.order(O.skLastRow.id));
    const trace = section(page);
    await expect(trace).toContainText(C.receipts.name);
    await expect(trace).toContainText('wystawi się sam');
  });

  test("an issued document drops the who-and-when line and compares itself with today's rules [order=issued]", async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.order(O.skIssued.id));
    const trace = section(page);
    await expect(trace.getByText('Wystawi', { exact: true })).toHaveCount(0);
    await trace.getByRole('button', { name: 'Dlaczego ten dokument' }).click();
    await expect(trace).toContainText('Wystawiono. Obecne reguły dają ten sam dokument.');
    await capture(page, testInfo, 'order-issued');
  });

  test('the held order card holds at a phone width, in dark [order, phone, dark]', async ({
    page,
  }, testInfo) => {
    await setTheme(page, 'dark');
    await page.setViewportSize(PHONE);
    await page.goto(PATHS.order(O.skHeldTwo.id));
    await expect(section(page).getByRole('link', { name: 'Popraw regułę' })).toBeVisible();
    await capture(page, testInfo, 'order-held-phone-dark');
  });

  test('a viewer sees the held state but no fix [order, role=viewer]', async ({
    page,
    api,
    env,
  }) => {
    const viewer = await provisionViewer(env, api);
    test.skip(viewer === null, 'this stack hands out no viewer account');
    try {
      await seedBrowserSession(page.context(), env, viewer!.creds);
      await page.goto(PATHS.order(O.ltHeld.id));
      const trace = section(page);
      await expect(trace).toContainText('Brak ustawienia');
      await expect(trace.getByRole('link')).toHaveCount(0);
    } finally {
      await sweepProvisionedAccounts(api);
    }
  });
});
