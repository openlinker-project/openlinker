/**
 * Demo data for #4472: drives the UI and LEAVES the data on the stack, so a
 * reviewer can click through named sender addresses afterwards. It is a seed,
 * not a regression test, so it runs only when asked: `E2E_SEED_DEMO=1`. Re-runs
 * end in the same state (the addresses list and the paid rule are replaced).
 *
 * - four mailboxes on Mailpit (ksiegowosc@, wysylka@, reklamacje@, hurt@kwiatowy.pl)
 * - Allegro lists them as named addresses (three ready names + one own name)
 * - a new rule "order paid" emails the buyer from Accounting
 * - the seeded "shipped" and "return arrived" emails send from Shipping and Returns
 * - each sends a real test email, read back from Mailpit
 */
import { test, expect } from '../../src/fixtures/test';
import type { ApiClient } from '../../src/api/api-client';
import { latestMailTo, shot } from '../../src/support/mailboxes';

const BOXES = [
  { address: 'ksiegowosc@kwiatowy.pl', name: 'Kwiatowy - księgowość', label: 'Księgowość' },
  { address: 'wysylka@kwiatowy.pl', name: 'Kwiatowy - wysyłka', label: 'Wysyłka' },
  { address: 'reklamacje@kwiatowy.pl', name: 'Kwiatowy - reklamacje', label: 'Zwroty i reklamacje' },
  { address: 'hurt@kwiatowy.pl', name: 'Kwiatowy - hurt', label: 'Hurt B2B' },
] as const;
const PAID_RULE = 'Opłacone: potwierdzenie z księgowości';
const TEST_TO = 'demo-4472@example.com';

test.describe.configure({ mode: 'serial' });
test.skip(process.env.E2E_SEED_DEMO !== '1', 'demo seed: set E2E_SEED_DEMO=1 to leave the data on the stack');
test.setTimeout(180_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
});

async function idOf(api: ApiClient, address: string): Promise<string | undefined> {
  return (await api.mailboxes.list()).mailboxes.find((m) => m.fromAddress === address)?.id;
}

test('mailboxes are added through the Mailboxes page', async ({ page, api }) => {
  for (const box of BOXES) {
    if (await idOf(api, box.address)) continue;
    await page.goto('/settings/mailboxes');
    await page.getByRole('button', { name: 'Dodaj skrzynkę' }).first().click();
    const panel = page.getByRole('dialog');
    await panel.getByLabel('Adres e-mail').fill(box.address);
    await panel.getByLabel('Nazwa nadawcy').fill(box.name);
    await panel.getByText('Inny serwer', { exact: true }).click();
    await panel.getByLabel('Serwer SMTP').fill('mailpit');
    await panel.getByLabel('Port').fill('1025');
    await panel.getByLabel('Login').fill(box.address);
    await panel.getByLabel('Hasło', { exact: true }).fill('mailpit-accepts-any');
    await panel.getByRole('button', { name: 'Zapisz i wyślij test' }).click();
    await expect(panel.getByText('Test wysłany')).toBeVisible({ timeout: 30_000 });
    await panel.getByRole('button', { name: 'Gotowe' }).click();
  }
  await page.goto('/settings/mailboxes');
  for (const box of BOXES) await expect(page.getByText(box.address).first()).toBeVisible();
  await shot(page, 'demo-01-mailboxes');
});

test('Allegro lists the four addresses under their names', async ({ page, api }) => {
  const allegro = (await api.connections.list()).find((c) => c.name === 'Allegro');
  if (!allegro) throw new Error('needs the Allegro connection');
  await page.goto(`/connections/${allegro.id}`);
  const card = page.getByTestId('buyer-mailbox-card');
  await card.scrollIntoViewIfNeeded();
  await card.getByRole('button', { name: /adresy/ }).click();
  const panel = page.getByRole('dialog');
  // Start from an empty list, so a re-run ends in the same state.
  while ((await panel.locator('[data-testid^="connection-address-"][data-testid$="0"]').count()) > 0) {
    await panel.getByTestId('connection-address-0').getByRole('button', { name: /^Usuń adres/ }).click();
  }
  for (const [index, box] of BOXES.entries()) {
    await panel.getByTestId('connection-address-add').click();
    const row = panel.getByTestId(`connection-address-${String(index)}`);
    const name = row.getByRole('combobox', { name: 'Do czego służy' });
    await name.click();
    if (box.label === 'Hurt B2B') {
      // An own name: typed, not picked.
      await page.keyboard.type(box.label);
      await page.keyboard.press('Enter');
    } else {
      await page.getByRole('option', { name: box.label, exact: true }).click();
    }
    const mailboxId = await idOf(api, box.address);
    await row.getByRole('combobox', { name: /^Skrzynka/ }).selectOption(mailboxId!);
  }
  await shot(page, 'demo-02-connection-panel');
  await panel.getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.locator('.toast__description', { hasText: 'Adresy zapisane.' })).toBeVisible();
  const list = card.getByTestId('buyer-mailbox-addresses');
  for (const box of BOXES) {
    await expect(list).toContainText(box.label);
    await expect(list).toContainText(box.address);
  }
  await shot(page, 'demo-03-connection-card');
});

test('a new "order paid" rule emails the buyer from Accounting', async ({ page, api }) => {
  for (const old of await api.automations.listByTrigger('order.paid')) {
    if (old.name === PAID_RULE) await api.automations.remove(old.id);
  }
  await page.goto('/automations/order.paid');
  await page.getByRole('button', { name: 'Nowa reguła' }).first().click();
  const composer = page.getByRole('dialog').first();
  await composer.getByPlaceholder(/np\./).fill(PAID_RULE);
  await composer.getByRole('combobox', { name: 'Wtedy 1' }).selectOption({ label: 'Wyślij e-mail' });
  const table = composer.getByTestId('buyer-email-channels');
  const from = table.locator('select[data-testid^="buyer-email-channel-from-"]').first();
  await from.selectOption({ label: 'Księgowość: ksiegowosc@kwiatowy.pl' });
  await expect(table.getByText('Zmieniony dla tego e-maila').first()).toBeVisible();

  await composer.getByTestId('automation-step-edit-content').click();
  const modal = page.getByTestId('automation-email-content-dialog');
  await modal.getByTestId('automation-email-subject').fill('Dziękujemy za wpłatę do zamówienia {order.reference}');
  await modal.getByRole('textbox', { name: 'Wiadomość' }).click();
  // "Insert field" appends at the end, so the field goes last.
  await page.keyboard.type('Fakturę wyślemy osobno. Otrzymaliśmy płatność za zamówienie ');
  await modal.getByRole('button', { name: '{order.reference}' }).click();
  await modal.getByTestId('automation-email-test-to').fill(TEST_TO);
  await modal.getByTestId('automation-email-test-send').click();
  await expect(modal.getByTestId('automation-email-test-sent')).toContainText(TEST_TO);
  const mail = await latestMailTo(TEST_TO);
  expect(mail.from).toBe('ksiegowosc@kwiatowy.pl');
  await shot(page, 'demo-04-paid-rule-email');
  await modal.getByTestId('automation-email-content-apply').click();

  await composer.getByText('Włącz po zapisaniu').click();
  await shot(page, 'demo-05-paid-rule');
  await composer.getByRole('button', { name: 'Zapisz regułę' }).click();
  await expect(composer).toBeHidden();
  const saved = (await api.automations.listByTrigger('order.paid')).find((r) => r.name === PAID_RULE);
  expect(saved?.isActive).toBe(true);
  await expect(page.getByText(PAID_RULE).first()).toBeVisible();
  await shot(page, 'demo-06-paid-rule-card');
});

for (const [template, label, address] of [
  ['shipped', 'Wysyłka', 'wysylka@kwiatowy.pl'],
  ['return-received', 'Zwroty i reklamacje', 'reklamacje@kwiatowy.pl'],
] as const) {
  test(`the "${template}" buyer email sends from ${label}`, async ({ page }) => {
    await page.goto(`/automations/emails/${template}`);
    await page.getByTestId('buyer-email-tab-channels').click();
    const from = page.locator('select[data-testid^="buyer-email-channel-from-"]').first();
    await from.selectOption({ label: `${label}: ${address}` });
    await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(page.locator('.toast__description').first()).toBeVisible();
    await shot(page, `demo-07-${template}-channels`);

    await page.getByTestId('buyer-email-tab-content').click();
    await expect(page.getByTestId('buyer-email-preview-from')).toContainText(address);
    const to = `${template}-${TEST_TO}`;
    await page.getByTestId('buyer-email-test-to').fill(to);
    await page.getByTestId('buyer-email-test-send').click();
    await expect(page.getByTestId('buyer-email-test-sent')).toContainText(to);
    expect((await latestMailTo(to)).from).toBe(address);
    await shot(page, `demo-08-${template}-test-sent`);
  });
}
