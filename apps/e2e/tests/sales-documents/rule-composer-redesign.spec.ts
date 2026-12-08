/**
 * Sales documents per channel: the rule composer and the Poland template, round 11 (#4492)
 *
 * The composer drawer and the three-question template wizard of the round-11 mockup
 * (`docs/plans/mockups/sales-documents-per-channel.html`): a new rule checked against the enabled
 * ones while it is written (clean for a country's first rule, "pokrywa się" otherwise, when only a
 * draft can be saved and the reason sits beside the blocked button); the last row repeated at the
 * end of the sentence; the example-order presets; and the template wizard on an empty country and
 * on a country whose enabled rule its rules overlap.
 *
 * Rewritten for round 11 from the #2189 modal redesign; the modal, its sectioned cards and the
 * retired providers page are gone.
 *
 * FIXTURE: `seedSalesDocumentChannelFixture` (SK has three enabled rules, PL none).
 *
 * @module tests/sales-documents
 */
import type { Locator } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import {
  CHANNEL_SEED_CONNECTIONS,
  seedPolandOverlapRule,
  seedSalesDocumentChannelFixture,
} from '../../src/support/sales-document-channel-seed';
import { DESKTOP, PATHS, PHONE, capture, usePolish } from './per-channel.helpers';

const C = CHANNEL_SEED_CONNECTIONS;

/** An invoice from the seed's invoice issuer: the document half of the composer. */
async function pickInvoices(composer: Locator): Promise<void> {
  await composer
    .getByRole('radiogroup', { name: 'Dokument' })
    .getByRole('radio', { name: 'Faktura' })
    .click();
  await composer
    .getByRole('radiogroup', { name: 'Kto wystawi fakturę' })
    .getByRole('radio', { name: new RegExp(C.invoices.name) })
    .click();
}

/** A new rule starts with an empty channel condition; drop it for a rule with no condition. */
async function dropChannel(composer: Locator): Promise<void> {
  await composer.getByRole('button', { name: 'Usuń warunek: Kanał' }).click();
}

test.describe('sales documents per channel: rule composer (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeEach(async ({ page }) => {
    await seedSalesDocumentChannelFixture();
    await usePolish(page);
  });

  test('a rule with no condition overlaps every enabled rule and can only be saved as a draft [composer=overlap]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('SK', '&rule=new'));
    const composer = page.getByRole('dialog', { name: 'Nowa reguła' });
    await expect(composer).toBeVisible();
    await dropChannel(composer);
    await pickInvoices(composer);
    await expect(composer.locator('#sd-comp-status')).toContainText(
      /Pokrywa się z 3 regułami\. Możesz ją zapisać tylko jako szkic\. Zawęź kanał albo zmień tamte reguły, żeby ją włączyć\./
    );
    await expect(composer.getByRole('button', { name: 'Zapisz i włącz' })).toBeDisabled();
    await expect(composer.getByRole('button', { name: 'Zapisz szkic' })).toBeEnabled();
    await expect(composer.locator('#sd-comp-why')).toBeVisible();
    // The last row is repeated at the end of the sentence: what the rest of the orders get.
    await expect(composer).toContainText('Pozostałe zamówienia ze Słowacji dostaną:');
    await capture(page, testInfo, 'composer-overlap');
  });

  test('the first rule of a country checks clean and can be saved and enabled [composer=ok]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('PL', '&rule=new'));
    const composer = page.getByRole('dialog', { name: 'Nowa reguła' });
    await dropChannel(composer);
    await pickInvoices(composer);
    await expect(composer.locator('#sd-comp-status')).toContainText('To pierwsza reguła w Polsce.');
    await expect(composer.getByRole('button', { name: 'Zapisz i włącz' })).toBeEnabled();
    await capture(page, testInfo, 'composer-first-rule');
  });

  test('an example order from the presets says whether the rule matches it [composer=try]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('PL', '&rule=new'));
    const composer = page.getByRole('dialog', { name: 'Nowa reguła' });
    await dropChannel(composer);
    await pickInvoices(composer);
    const presets = composer.getByRole('group', { name: 'Przykładowe zamówienia' });
    await expect(presets).toBeVisible();
    await presets.getByRole('button').first().click();
    // A rule with no condition matches every order.
    await expect(composer.getByText('Reguła pasuje')).toBeVisible();
    await expect(composer.getByText(/Zamówienie dostanie/)).toBeVisible();
    await capture(page, testInfo, 'composer-try');
  });

  test('the composer fits a phone: its footer is one row [composer, phone]', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(PHONE);
    await page.goto(PATHS.rules('SK', '&rule=new'));
    const composer = page.getByRole('dialog', { name: 'Nowa reguła' });
    await expect(composer.getByRole('button', { name: 'Zapisz i włącz' })).toBeVisible();
    await capture(page, testInfo, 'composer-phone');
  });
});

test.describe('sales documents per channel: Poland template (round 11)', () => {
  test.use({ viewport: DESKTOP });

  test.beforeEach(async ({ page }) => {
    await seedSalesDocumentChannelFixture();
    await usePolish(page);
  });

  test('on an empty country the wizard asks three questions and previews the waiting orders [template=empty]', async ({
    page,
  }, testInfo) => {
    await page.goto(PATHS.rules('PL'));
    await page.getByRole('button', { name: 'Ustaw w trzech pytaniach' }).click();
    const wizard = page.getByRole('dialog', { name: 'Szablon dla Polski' });
    await expect(wizard).toBeVisible();
    await expect(wizard.getByRole('heading', { name: /Kto wystawia paragony\?/ })).toBeVisible();
    await expect(wizard.getByRole('heading', { name: /Kto wystawia faktury\?/ })).toBeVisible();
    await expect(
      wizard.getByRole('heading', { name: /Firma kupuje za mniej niż 450 zł\. Co dostaje\?/ })
    ).toBeVisible();
    await expect(wizard.getByRole('heading', { name: 'Wynik' })).toBeVisible();
    await expect(wizard).toContainText('Pozostałe zamówienia z Polski');
    // The seed's two Polish orders wait, so the preview has something to split.
    await expect(wizard.getByRole('status')).toContainText(
      /(zamówienie dostanie|zamówienia dostaną|zamówień dostanie):/
    );
    await expect(wizard.getByRole('button', { name: /^Przyjmij/ })).toBeVisible();
    await capture(page, testInfo, 'template-empty-country');
  });

  test('the template is also reachable from "Dodaj regułę" once the country has rules', async ({
    page,
  }) => {
    await seedPolandOverlapRule();
    await page.goto(PATHS.rules('PL'));
    await page.getByRole('button', { name: 'Dodaj regułę' }).click();
    await page.getByRole('menuitem', { name: /Z szablonu dla Polski/ }).click();
    await expect(page.getByRole('dialog', { name: 'Szablon dla Polski' })).toBeVisible();
  });

  test('rules that overlap an enabled rule are marked as drafts before anything is saved [template=overlap]', async ({
    page,
  }, testInfo) => {
    await seedPolandOverlapRule();
    await page.goto(PATHS.rules('PL', '&template=1'));
    const wizard = page.getByRole('dialog', { name: 'Szablon dla Polski' });
    await expect(wizard).toBeVisible();
    await expect(wizard.getByText(/pokrywa(ją)? się z regułami, które już działają/)).toBeVisible();
    await expect(wizard.getByText('zapisze się jako szkic').first()).toBeVisible();
    await expect(wizard.getByRole('button', { name: /^Przyjmij/ })).toBeVisible();
    await capture(page, testInfo, 'template-overlap');
  });
});
