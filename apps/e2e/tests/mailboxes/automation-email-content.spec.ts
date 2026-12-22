/**
 * A rule's email content in a modal (#4472)
 *
 * In the rule composer the "Send email" step keeps the recipient and the sender
 * and shows its content as a short summary; "Edit content" opens a modal with
 * the same editing the buyer-email editor has: subject, formatted message,
 * merge fields, a preview and a real test send (read back from Mailpit). A
 * seeded buyer-email rule opens in the composer too, and its step links to the
 * email editor instead.
 *
 * Runs in the `mailboxes` project against a real stack with Mailpit
 * (`E2E_MAILPIT_URL`). Nothing is saved: the new rule is closed unsaved.
 *
 * @module tests/mailboxes
 */
import { test, expect } from '../../src/fixtures/test';
import { latestMailTo, shot } from '../../src/support/mailboxes';

const TEST_TO = `regula+${String(Date.now())}@example.com`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
});

test('a new rule edits its email content in a modal, with a preview and a real test send', async ({ page }) => {
  await page.goto('/automations/order.shipped');
  await page.getByRole('button', { name: 'Nowa reguła' }).first().click();
  const composer = page.getByRole('dialog').first();
  await composer.getByRole('combobox', { name: 'Wtedy 1' }).selectOption({ label: 'Wyślij e-mail' });
  // A new email step starts on the buyer, with the same channels table as the email editor.
  await expect(composer.getByTestId('buyer-email-channels')).toBeVisible();
  await shot(page, 'e2e-25-rule-step-channels');
  await composer.getByRole('combobox', { name: 'Do kupującego' }).selectOption('address');
  await expect(composer.getByTestId('buyer-email-channels')).toBeHidden();
  await composer.getByRole('textbox', { name: 'Adres e-mail' }).fill('zespol@kwiatowy.pl');
  await expect(composer.getByTestId('automation-email-summary')).toContainText('Brak treści');
  await shot(page, 'e2e-20-rule-step-summary');

  await composer.getByTestId('automation-step-edit-content').click();
  const modal = page.getByTestId('automation-email-content-dialog');
  await expect(modal).toBeVisible();
  await modal.getByTestId('automation-email-subject').fill('Zamówienie {order.reference} wysłane');
  await modal.getByRole('textbox', { name: 'Wiadomość' }).click();
  await page.keyboard.type('Paczka do zamówienia ');
  await modal.getByRole('button', { name: '{order.reference}' }).click();
  // The field lands at the caret and focus is back in the message, so typing carries on after it.
  await page.keyboard.type(' jest w drodze.');
  await expect(modal.getByTestId('automation-email-preview')).toContainText('Paczka do zamówienia SHOP-4821 jest w drodze.');
  await shot(page, 'e2e-21-rule-email-modal');

  await test.step('the test send arrives in Mailpit as html with a text part', async () => {
    await modal.getByTestId('automation-email-test-to').fill(TEST_TO);
    await modal.getByTestId('automation-email-test-send').click();
    await expect(modal.getByTestId('automation-email-test-sent')).toContainText(TEST_TO);
    await shot(page, 'e2e-22-rule-email-test-sent');
    const mail = await latestMailTo(TEST_TO);
    expect(mail.subject).toBe('Zamówienie SHOP-4821 wysłane');
    expect(mail.html).toContain('<p>');
    expect(mail.text).toContain('SHOP-4821');
  });

  await modal.getByTestId('automation-email-content-apply').click();
  await expect(modal).toBeHidden();
  const summary = composer.getByTestId('automation-email-summary');
  await expect(summary).toContainText('Zamówienie {order.reference} wysłane');
  await expect(summary).toContainText('Paczka do zamówienia {order.reference} jest w drodze.');
  await shot(page, 'e2e-23-rule-step-filled');
});

test('a rule picks its channels in its own section, and the email step lists only those', async ({ page }) => {
  await page.goto('/automations/order.shipped');
  await page.getByRole('button', { name: 'Nowa reguła' }).first().click();
  const composer = page.getByRole('dialog').first();
  const scope = composer.getByTestId('automation-channel-scope');
  await expect(scope.getByRole('radio', { name: 'Wszystkie kanały' })).toBeChecked();

  await test.step('"order comes from" is no longer an "only if" condition', async () => {
    await composer.getByRole('button', { name: 'Dodaj warunek' }).click();
    const options = await composer.getByRole('combobox', { name: 'Tylko jeśli' }).locator('option').allTextContents();
    expect(options.join('|')).not.toMatch(/pochodzi z/i);
  });

  await scope.getByRole('radio', { name: 'Wybrane' }).click();
  const rows = scope.locator('[data-testid^="automation-channel-"]');
  await expect(rows.first()).toBeVisible();
  const firstId = ((await rows.first().getAttribute('data-testid')) ?? '').replace('automation-channel-', '');
  await rows.first().getByRole('checkbox').check();
  await composer.getByRole('combobox', { name: 'Wtedy 1' }).selectOption({ label: 'Wyślij e-mail' });
  const table = composer.getByTestId('buyer-email-channels');
  await expect(table.locator('[data-testid^="buyer-email-channel-"][data-testid$="' + firstId + '"]').first()).toBeVisible();
  await expect(table.getByRole('switch')).toHaveCount(0);
  await shot(page, 'e2e-26-rule-channel-scope');
});

test('a seeded buyer-email rule opens in the composer and its step links to the email editor', async ({ page }) => {
  await page.goto('/automations/order.shipped');
  const card = page.locator('article.auto-rule', { hasText: 'E-mail do kupującego: zamówienie wysłane' });
  await card.locator('.auto-rule__name').click();
  const composer = page.getByRole('dialog').first();
  // The stored name is English; the field shows it in the operator's language.
  await expect(composer.getByRole('textbox').first()).toHaveValue('E-mail do kupującego: zamówienie wysłane');
  const link = composer.getByTestId('automation-step-edit-email');
  await expect(link).toHaveAttribute('href', '/automations/emails/shipped');
  await shot(page, 'e2e-24-seeded-rule-composer');
  await link.click();
  await expect(page).toHaveURL(/\/automations\/emails\/shipped$/);
});
