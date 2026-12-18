/**
 * Sales documents per channel: Reguły, Kraje and Połączenia, round 11 (#4492)
 *
 * The settings half of the round-11 mockup (`docs/plans/mockups/sales-documents-per-channel.html`,
 * MockPanel states named in each test): one rules card per country read from the top, ending in
 * the explicit last row "Pozostałe zamówienia z <kraj>" (a document, "jak pozostałe kraje" or
 * "wstrzymaj"); overlapping rules with "Popraw regułę"; a draft whose "Włącz" stays visible with its
 * reason; the per-channel view and "Tylko z problemami"; 18 and 120 channels; an empty country
 * that offers the Poland template; Kraje with a country on hold; Połączenia, where a mode change
 * asks first and says what it does, and batches are offered only to an issuer of invoices.
 *
 * Rewritten for round 11 from the #2563 M10 market list, whose market section, routing dialog and
 * acknowledgement no longer exist.
 *
 * FIXTURE: `seedSalesDocumentChannelFixture` (SK overlap, LT on hold, HU inherit, PL empty). Every
 * test re-seeds, so a last row changed by one test never leaks into the next.
 *
 * @module tests/sales-documents
 */
import { test, expect } from '../../src/fixtures/test';
import {
  provisionViewer,
  seedBrowserSession,
  sweepProvisionedAccounts,
} from '../../src/support/access-control';
import {
  CHANNEL_SEED_CONNECTIONS,
  removeManyChannels,
  seedManyChannels,
  seedSalesDocumentChannelFixture,
} from '../../src/support/sales-document-channel-seed';
import { DESKTOP, PATHS, PHONE, capture, setTheme, usePolish } from './per-channel.helpers';

const C = CHANNEL_SEED_CONNECTIONS;

test.describe('sales documents per channel: rules page (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeEach(async ({ page }) => {
    await seedSalesDocumentChannelFixture();
    await usePolish(page);
  });

  test('the rules list reads from the top and ends with the last row set to a document [last-row=doc]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('SK'));
    await expect(
      page.getByRole('heading', { level: 2, name: /Reguły dla zamówień ze Słowacji/ })
    ).toBeVisible();
    const list = page.getByRole('list', { name: 'Reguły, od góry' });
    await expect(list.locator('li.sd-rule')).toHaveCount(4);
    const lastRow = page.locator('#sd-fallback');
    await expect(lastRow).toContainText('Pozostałe zamówienia ze Słowacji');
    await expect(lastRow).toContainText('Paragon');
    await expect(lastRow).toContainText(C.receipts.name);
    await capture(page, testInfo, 'rules-last-row-document');
  });

  test('the header counts the waiting and the held orders and opens the held ones in Sprawdź zamówienia', async ({
    page,
  }) => {
    await page.goto(PATHS.rules('SK'));
    const held = page.locator('.sd-head__stats .sd-stat.is-held');
    await expect(held).toContainText('1');
    await expect(held).toContainText('wstrzymane');
    await held.click();
    await expect(page).toHaveURL(/\/settings\/sales-documents\/check\?.*outcome=held/);
  });

  test('two enabled rules that overlap say so, and "Popraw regułę" opens the composer with the other marked [held=two-rules]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('SK'));
    const clashing = page.locator('li.sd-rule.is-clash');
    await expect(clashing.first()).toBeVisible();
    await expect(clashing.first()).toContainText('pokrywa się');
    await expect(clashing.first()).toContainText('To samo zamówienie pasuje też do');
    await capture(page, testInfo, 'rules-overlap');
    await clashing.first().getByRole('button', { name: 'Popraw regułę' }).click();
    await expect(page).toHaveURL(/rule=[^&]+&hl=|hl=[^&]+.*rule=/);
    const composer = page.getByRole('dialog', { name: /Edytuj regułę|Edytuj szkic|Nowa reguła/ });
    await expect(composer).toBeVisible();
    await expect(composer.getByText('ta reguła zatrzymała zamówienie')).toBeVisible();
    await capture(page, testInfo, 'composer-fix-highlight');
  });

  test('a draft is drawn as a draft and keeps "Włącz" visible with the reason it cannot be enabled [rule=draft]', async ({
    page,
  }) => {
    await page.goto(PATHS.rules('SK'));
    const draft = page.locator('li.sd-rule.is-draft');
    await expect(draft).toHaveCount(1);
    await expect(draft).toContainText('Szkic');
    const enable = draft.getByRole('button', { name: 'Włącz' });
    await expect(enable).toBeVisible();
    await expect(enable).toHaveAttribute('aria-disabled', 'true');
    await expect(draft).toContainText(/Nie można włączyć: to samo zamówienie pasowałoby też do/);
  });

  test('the last row changes to "jak pozostałe kraje" and says what that gives [last-row=inherit]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('SK'));
    const lastRow = page.locator('#sd-fallback');
    await lastRow.getByRole('button', { name: 'Zmień' }).click();
    await lastRow.getByRole('radio', { name: 'Jak pozostałe kraje' }).click();
    await expect(lastRow).toContainText('Dostaną to samo co pozostałe kraje');
    await capture(page, testInfo, 'rules-last-row-inherit-edit');
    await lastRow.getByRole('button', { name: 'Zapisz' }).click();
    await expect(lastRow).not.toHaveClass(/is-open/);
    await expect(lastRow).toContainText('Jak pozostałe kraje');
  });

  test('"wstrzymaj" warns with the number of orders it would stop and says it on its button [last-row=hold]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('SK'));
    const lastRow = page.locator('#sd-fallback');
    await lastRow.getByRole('button', { name: 'Zmień' }).click();
    await lastRow.getByRole('radio', { name: 'Wstrzymaj' }).click();
    const warn = lastRow.getByRole('note');
    // The shop order and the order with no channel fall to the last row today: both would stop.
    await expect(warn).toContainText(/2 zamówienia zatrzymają się bez dokumentu/);
    await expect(lastRow.getByRole('button', { name: 'Wstrzymaj 2 zamówienia' })).toBeVisible();
    await capture(page, testInfo, 'rules-last-row-hold-warn');
    await lastRow.getByRole('button', { name: 'Anuluj' }).click();
    await expect(lastRow).toContainText(C.receipts.name);
  });

  test('"?lastRow=1" lands on the open last-row editor, the fix a held order links to', async ({
    page,
  }) => {
    await page.goto(PATHS.rules('LT', '&lastRow=1'));
    const lastRow = page.locator('#sd-fallback');
    await expect(lastRow).toHaveClass(/is-open/);
    await expect(lastRow.getByRole('radio', { name: 'Wstrzymaj' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
  });

  test('the per-channel view and "Tylko z problemami" show the same rules another way [view=channels]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('SK'));
    await page.getByRole('radio', { name: 'Co dostanie zamówienie (po kanałach)' }).click();
    await expect(
      page.getByRole('list', { name: 'Co dostanie zamówienie, po kanałach' })
    ).toBeVisible();
    await capture(page, testInfo, 'rules-view-channels');
    await page.getByRole('radio', { name: 'Lista reguł' }).click();
    const problems = page.getByRole('button', { name: /Tylko z problemami/ });
    await problems.click();
    await expect(problems).toHaveAttribute('aria-pressed', 'true');
    // Only the overlapping rules and the blocked draft remain.
    await expect(page.locator('li.sd-rule:not(.is-clash):not(.is-draft)')).toHaveCount(0);
  });

  test('a country with no rules says the last row decides and offers the Poland template [country=empty]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('PL'));
    await expect(
      page.getByText(
        /Polska nie ma jeszcze reguł\. Każde zamówienie dostaje to, co ustawiono w ostatnim wierszu\./
      )
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ustaw w trzech pytaniach' })).toBeVisible();
    await expect(page.locator('#sd-fallback')).toContainText('Jak pozostałe kraje');
    await capture(page, testInfo, 'rules-empty-country');
  });

  test('the channel page is the same page filtered to one channel', async ({ page }) => {
    await page.goto(`/settings/sales-documents/channels/${C.erli.id}?country=SK`);
    await expect(page.getByRole('heading', { level: 2, name: /kanał Erli 4492/ })).toBeVisible();
    // The Erli rule, the rule with no channel condition and the draft reach Erli; the Allegro rule does not.
    await expect(page.locator('li.sd-rule')).toHaveCount(3);
  });

  test('the rules page holds at a phone width, in dark [phone, dark]', async ({
    page,
  }, testInfo) => {
    await setTheme(page, 'dark');
    await page.setViewportSize(PHONE);
    await page.goto(PATHS.rules('SK'));
    await expect(page.getByRole('list', { name: 'Reguły, od góry' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow, 'nothing scrolls sideways at 390 px').toBeLessThanOrEqual(1);
    await capture(page, testInfo, 'rules-phone-dark');
  });
});

test.describe('sales documents per channel: many channels (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeEach(async ({ page }) => {
    await seedSalesDocumentChannelFixture();
    await usePolish(page);
  });

  test.afterAll(async () => {
    await removeManyChannels();
  });

  for (const extra of [15, 117] as const) {
    test(`with ${String(extra + 3)}+ channels the channel switch searches and the per-channel view pages [channels=${String(extra + 3)}]`, async ({
      page,
    }, testInfo) => {
      await seedManyChannels(extra);
      await page.goto(PATHS.rules('SK'));
      await page.locator('.sd-viewbar .sd-scope:not(.sd-cpick) .sd-scope__btn').click();
      const search = page.getByRole('textbox', { name: 'Szukaj kanału' });
      await expect(search).toBeVisible();
      await search.fill('partnerski 007');
      await expect(page.getByRole('button', { name: 'Sklep partnerski 007' })).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('radio', { name: 'Co dostanie zamówienie (po kanałach)' }).click();
      await expect(
        page.getByRole('list', { name: 'Co dostanie zamówienie, po kanałach' })
      ).toBeVisible();
      await capture(page, testInfo, `rules-channels-${String(extra + 3)}`);
    });
  }
});

test.describe('sales documents per channel: a read-only role (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test('a viewer reads the rules and the last row but changes nothing [role=viewer]', async ({
    page,
    api,
    env,
  }) => {
    await seedSalesDocumentChannelFixture();
    const viewer = await provisionViewer(env, api);
    test.skip(viewer === null, 'this stack hands out no viewer account');
    try {
      await usePolish(page);
      await seedBrowserSession(page.context(), env, viewer!.creds);
      await page.goto(PATHS.rules('SK'));
      await expect(page.getByRole('button', { name: 'Dodaj regułę' })).toBeDisabled();
      await expect(
        page.locator('#sd-fallback').getByRole('button', { name: 'Zmień' })
      ).toBeDisabled();
      await expect(page.locator('li.sd-rule.is-clash').first()).toBeVisible();
    } finally {
      await sweepProvisionedAccounts(api);
    }
  });
});

test.describe('sales documents per channel: Kraje (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeEach(async ({ page }) => {
    await seedSalesDocumentChannelFixture();
    await usePolish(page);
  });

  test('Kraje lists each configured country with its last row, one of them on hold [kraje=hold]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.countries);
    const table = page.getByRole('table', { name: 'Kraje z ustawieniami' });
    await expect(table).toBeVisible();
    const lithuania = table.getByRole('button', { name: 'Litwa: otwórz reguły' });
    await expect(lithuania).toContainText('Wstrzymaj');
    await expect(lithuania).toContainText('bez dokumentu, świadomie');
    await expect(table.getByRole('button', { name: 'Słowacja: otwórz reguły' })).toContainText(
      C.receipts.name
    );
    await expect(table.getByRole('button', { name: 'Węgry: otwórz reguły' })).toContainText(
      'Jak pozostałe kraje'
    );
    // "Pozostałe kraje" lives here and only here.
    await expect(page.locator('.sd-kraje__world')).toContainText('Pozostałe kraje');
    await capture(page, testInfo, 'kraje-hold');
    await lithuania.click();
    await expect(page).toHaveURL(/\/settings\/sales-documents\?country=LT/);
  });
});

test.describe('sales documents per channel: Połączenia (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeEach(async ({ page }) => {
    await seedSalesDocumentChannelFixture();
    await usePolish(page);
  });

  test('batches are offered only to an issuer of invoices, with the reason beside the refused one [batches=invoices-only]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.connections);
    const receipts = page.getByRole('radiogroup', { name: `Kiedy wystawia ${C.receipts.name}` });
    await expect(receipts.getByRole('radio', { name: 'Partiami' })).toBeDisabled();
    await expect(
      page
        .getByText(
          'Partie są tylko dla faktur, a ten wystawca daje też paragony, które powstają przy sprzedaży.'
        )
        .first()
    ).toBeVisible();
    const invoices = page.getByRole('radiogroup', { name: `Kiedy wystawia ${C.invoices.name}` });
    await expect(invoices.getByRole('radio', { name: 'Partiami' })).toBeEnabled();
    await capture(page, testInfo, 'connections-batches-invoices-only');
  });

  test('switching an issuer to "ręcznie" asks first and says what waits for the button [mode-dialog=manual]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.connections);
    const receipts = page.getByRole('radiogroup', { name: `Kiedy wystawia ${C.receipts.name}` });
    await receipts.getByRole('radio', { name: 'Ręcznie' }).click();
    const dialog = page.getByRole('dialog', { name: `${C.receipts.name}: ręcznie?` });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(`Od teraz ${C.receipts.name} nie wystawi nic samo.`);
    await capture(page, testInfo, 'connections-mode-dialog-manual');
    await dialog.getByRole('button', { name: 'Anuluj' }).click();
    await expect(dialog).toBeHidden();
    await expect(receipts.getByRole('radio', { name: 'Po opłaceniu' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
  });

  test('switching an issuer of invoices to "partiami" says how many invoices wait for the batch [mode-dialog=batch]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.connections);
    const invoices = page.getByRole('radiogroup', { name: `Kiedy wystawia ${C.invoices.name}` });
    await invoices.getByRole('radio', { name: 'Partiami' }).click();
    const dialog = page.getByRole('dialog', { name: `${C.invoices.name}: partiami?` });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      /Najbliższa partia (dziś|jutro) o \d{2}:\d{2}(: |\. Teraz nic na nią nie czeka\.)/
    );
    await expect(dialog.getByRole('button', { name: 'Zmień na: partiami' })).toBeVisible();
    await capture(page, testInfo, 'connections-mode-dialog-batch');
    await dialog.getByRole('button', { name: 'Anuluj' }).click();
  });
});
