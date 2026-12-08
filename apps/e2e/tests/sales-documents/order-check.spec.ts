/**
 * Sales documents per channel: Sprawdź zamówienia, round 11 (#4492)
 *
 * The order check of the round-11 mockup (`docs/plans/mockups/sales-documents-per-channel.html`,
 * "#sprawdz"): what real orders get under today's rules, and why, with nothing issued. One
 * proportional row per outcome of the waiting orders is the filter, and BOTH held states are
 * always listed, last ("Wstrzymane: reguły się pokrywają", "Wstrzymane: brak ustawienia"); tabs
 * "Czeka na dokument" / "Wystawione" / "Wszystkie"; the facts filters with removable chips; "Bez
 * kanału" in the channel switch; the trace of the chosen order, which lists only the rules that
 * can reach its channel and shows the rest-of-the-world step only when the country hands over.
 *
 * Replaces the #3191 composer dry-run spec, whose modal panel no longer exists; the composer's
 * example-order check is covered by `rule-composer-redesign.spec.ts`.
 *
 * FIXTURE: `seedSalesDocumentChannelFixture`. SK waits with four orders (held two-rules, by hand,
 * the last row twice) and has one issued; LT holds on its last row; HU hands over to the rest of
 * the world, which is not set.
 *
 * @module tests/sales-documents
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import {
  CHANNEL_SEED_CONNECTIONS,
  CHANNEL_SEED_ISSUED_NUMBER,
  CHANNEL_SEED_ORDERS,
  seedSalesDocumentChannelFixture,
} from '../../src/support/sales-document-channel-seed';
import { DESKTOP, PATHS, PHONE, capture, setTheme, usePolish } from './per-channel.helpers';

const C = CHANNEL_SEED_CONNECTIONS;
const O = CHANNEL_SEED_ORDERS;

const outcomes = (page: Page): Locator =>
  page.getByRole('group', { name: 'Filtruj według wyniku' });
const row = (page: Page, number: string): Locator =>
  page.locator('.sd-t2-list button.sd-t2-row', { hasText: number });
const pane = (page: Page): Locator => page.locator('.sd-t2-pane');
/** The rest-of-the-world step: its title shares the line with the note, so match the start. */
const worldStep = (trace: Locator): Locator =>
  trace.locator('.sd-steps2__t').filter({ hasText: /^Pozostałe kraje/ });

test.describe('sales documents per channel: Sprawdź zamówienia (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeAll(async () => {
    await seedSalesDocumentChannelFixture();
  });

  test.beforeEach(async ({ page }) => {
    await usePolish(page);
  });

  test('opens on "Czeka na dokument" with one row per outcome and both held states last [check=waiting]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.check('country=SK'));
    await expect(page.getByText('4 zamówienia czekają na dokument.')).toBeVisible();
    await expect(page.getByRole('tab', { name: /Czeka na dokument/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    const buttons = outcomes(page).getByRole('button');
    await expect(buttons).toHaveCount(4);
    await expect(buttons.nth(0)).toContainText(`Paragon${C.receipts.name}2`);
    await expect(buttons.nth(1)).toContainText(`Faktura${C.invoices.name}1`);
    await expect(buttons.nth(2)).toContainText('Wstrzymane: reguły się pokrywają1');
    await expect(buttons.nth(3)).toContainText('Wstrzymane: brak ustawienia0');
    await expect(buttons.nth(3)).toBeDisabled();
    await capture(page, testInfo, 'check-waiting');
  });

  test('each row says what the order gets: the held state, by hand, the issuer', async ({
    page,
  }) => {
    await page.goto(PATHS.check('country=SK'));
    await expect(row(page, O.skHeldTwo.number)).toContainText('Reguły się pokrywają');
    await expect(row(page, O.skManual.number)).toContainText('Faktura, ręcznie');
    await expect(row(page, O.skLastRow.number)).toContainText(`Paragon, ${C.receipts.name}`);
  });

  test('the "reguły się pokrywają" row filters the list, and the trace shows the two rules and the other channel in one line [check=held-two]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.check('country=SK'));
    await outcomes(page)
      .getByRole('button', { name: /Wstrzymane: reguły się pokrywają/ })
      .click();
    await expect(page).toHaveURL(/outcome=held%3Atwo-rules/);
    await expect(page.locator('.sd-t2-list button.sd-t2-row')).toHaveCount(1);
    const trace = pane(page);
    await expect(trace.getByRole('heading', { name: O.skHeldTwo.number })).toBeVisible();
    await expect(trace).toContainText('Wstrzymane: reguły się pokrywają');
    await expect(trace).toContainText(
      'Pasują 2 reguły naraz. Zmień jedną z nich, a zamówienie dostanie dokument.'
    );
    await expect(trace).toContainText('pasują 2 naraz');
    // The Erli rule can never reach an Allegro order: one line, not a row to read.
    await expect(trace).toContainText('1 reguła dotyczy innych kanałów.');
    await expect(trace).toContainText('pominięte, bo reguły się pokrywają');
    await capture(page, testInfo, 'check-held-two-rules');
  });

  test('an order held on its country\'s last row reads "brak ustawienia" and its trace has no rest-of-the-world step [check=held-none]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.check('country=LT'));
    await expect(row(page, O.ltHeld.number)).toContainText('Brak ustawienia');
    const trace = pane(page);
    await expect(trace).toContainText('Wstrzymane: brak ustawienia');
    await expect(trace).toContainText(
      'Żadna reguła nie pasuje, a pozostałe zamówienia z Litwy są wstrzymywane.'
    );
    await expect(trace).toContainText('wstrzymuje, bo tak ustawiono');
    await expect(worldStep(trace)).toHaveCount(0);
    await capture(page, testInfo, 'check-held-no-setting');
  });

  test('a country whose last row is "jak pozostałe kraje" shows the rest-of-the-world step [check=inherit]', async ({
    page,
  }) => {
    await page.goto(PATHS.check('country=HU'));
    const trace = pane(page);
    await expect(trace).toContainText('Pozostałe zamówienia z Węgier');
    await expect(trace).toContainText('odsyła do pozostałych krajów');
    await expect(worldStep(trace)).toBeVisible();
  });

  test("an order the country's last row decides names it and hides the rest of the world [check=last-row]", async ({
    page,
  }) => {
    await page.goto(PATHS.check(`country=SK&order=${O.skLastRow.id}`));
    const trace = pane(page);
    await expect(trace).toContainText(
      'Żadna reguła nie pasuje, więc dokument z wiersza „pozostałe zamówienia ze Słowacji”.'
    );
    await expect(trace).toContainText('Wystawi się sam po opłaceniu.');
    await expect(trace).toContainText('użyte, bo żadna reguła nie pasuje');
    await expect(worldStep(trace)).toHaveCount(0);
    // The issuer is a circle, a channel a square.
    await expect(trace.locator('.sd-verdict .sd-logo--prov')).toHaveCount(1);
  });

  test('"Wystawione" lists the issued order with its number, and the trace compares it with today\'s rules [check=issued]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.check('country=SK'));
    await page.getByRole('tab', { name: /Wystawione/ }).click();
    await expect(row(page, O.skIssued.number)).toContainText(CHANNEL_SEED_ISSUED_NUMBER);
    await expect(pane(page)).toContainText('Wystawiono. Obecne reguły dają ten sam dokument.');
    await capture(page, testInfo, 'check-issued');
  });

  test('"Bez kanału" in the channel switch finds the order with no channel, whose tax number is unknown [check=no-channel]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.check('country=SK'));
    await page.locator('.sd-t2-tools .sd-scope:not(.sd-cpick) .sd-scope__btn').click();
    await page.getByRole('button', { name: /Bez kanału/ }).click();
    await expect(page).toHaveURL(/sourceUnknown=1/);
    await expect(page.locator('.sd-t2-list button.sd-t2-row')).toHaveCount(1);
    const facts = pane(page).getByRole('list', { name: 'Dane zamówienia' });
    await expect(facts).toContainText('bez kanału');
    await expect(facts).toContainText('nieznany');
    await capture(page, testInfo, 'check-no-channel');
  });

  test('a facts filter becomes a removable chip [check=filters]', async ({ page }, testInfo) => {
    await page.goto(PATHS.check('country=SK'));
    await page.getByRole('button', { name: /Filtry/ }).click();
    await page.getByRole('combobox', { name: 'Numer podatkowy' }).selectOption('unknown');
    const chip = page.getByRole('button', { name: 'Usuń filtr: Numer podatkowy: nieznany' });
    await expect(chip).toBeVisible();
    await capture(page, testInfo, 'check-filters');
    await chip.click();
    await expect(chip).toHaveCount(0);
  });

  test('with every country the rows name the delivery country [check=foreign]', async ({
    page,
  }) => {
    await page.goto(PATHS.check());
    await page.getByRole('tab', { name: /Wszystkie/ }).click();
    await expect(row(page, O.ltHeld.number)).toContainText('LT');
  });

  test('"Otwórz zamówienie" opens the order page', async ({ page }) => {
    await page.goto(PATHS.check(`country=SK&order=${O.skManual.id}`));
    await pane(page).getByRole('button', { name: 'Otwórz zamówienie' }).click();
    await expect(page).toHaveURL(new RegExp(`/orders/${O.skManual.id}`));
  });

  test('on a phone the trace opens under the tapped row, in dark [check, phone, dark]', async ({
    page,
  }, testInfo) => {
    await setTheme(page, 'dark');
    await page.setViewportSize(PHONE);
    await page.goto(PATHS.check('country=SK'));
    const held = row(page, O.skHeldTwo.number);
    await held.click();
    await expect(held).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.locator('.sd-t2-inline').getByText('Wstrzymane: reguły się pokrywają')
    ).toBeVisible();
    await capture(page, testInfo, 'check-phone-dark');
  });
});
