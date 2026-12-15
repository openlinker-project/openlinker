/**
 * Mailboxes (#4472)
 *
 * One list of mailboxes OpenLinker sends from, end to end and in Polish: the
 * Settings row, the Mailboxes page (add through the "Other server" path and
 * through the Gmail preset, the test send, the account-email pick), the
 * connection's default mailbox, the refused delete of a mailbox still in use,
 * and the per-connection sender in a rule's "Send email" step.
 *
 * Runs against a real stack (`pnpm exec playwright test --project=mailboxes`).
 * Requirements: an SMTP catcher the api reaches as `mailpit:1025` (Mailpit
 * accepts any login), an `Allegro` connection, the seeded "shipped" buyer-email
 * rule, and `E2E_DATABASE_URL` (the admin gets an email address if it has
 * none, so the test send has somewhere to go), and `E2E_MAILPIT_URL` (Mailpit's
 * web origin, read to check which mailbox a password reset left from). Every change is put back in
 * `afterAll`. With `E2E_SHOTS_DIR` set, each step leaves a screenshot.
 *
 * @module tests/mailboxes
 */
import { test, expect } from '../../src/fixtures/test';
import type { ApiClient } from '../../src/api/api-client';
import type { AutomationRuleView, Connection } from '../../src/api/api.types';
import { findBuyerEmailRule } from '../../src/support/buyer-emails';
import { ensureUserEmail, passwordResetSender, shot } from '../../src/support/mailboxes';

const SHOP_ADDRESS = `obsluga+${String(Date.now())}@ogrod24.pl`;
const GMAIL_ADDRESS = `sklep+${String(Date.now())}@ogrod24.pl`;
const FALLBACK_ADMIN_EMAIL = 'admin@kwiatowy.pl';

test.describe.configure({ mode: 'serial' });

// The UI is shown in Polish, the language of the copy asserted below. The saved
// language preference outranks the browser's, so it is set explicitly.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
});

let allegro: Connection;
let rule: AutomationRuleView;
let originalAccountId: string | null = null;
let adminEmail = FALLBACK_ADMIN_EMAIL;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function mailboxIdByAddress(api: ApiClient, address: string): Promise<string | undefined> {
  return (await api.mailboxes.list()).mailboxes.find((m) => m.fromAddress === address)?.id;
}

test.beforeAll(async ({ api }) => {
  adminEmail = await ensureUserEmail('admin', FALLBACK_ADMIN_EMAIL);
  const connections = await api.connections.list();
  const found = connections.find((c) => c.name === 'Allegro');
  if (!found) throw new Error('This suite needs a connection named "Allegro".');
  allegro = found;
  const seeded = await findBuyerEmailRule(api, 'shipped');
  if (!seeded) throw new Error('The seeded "shipped" buyer-email rule is missing.');
  rule = await api.automations.getById(seeded.id);
  originalAccountId = (await api.mailboxes.list()).accountMailboxId;
});

test.afterAll(async ({ api }) => {
  await api.connections.update(allegro.id, { config: allegro.config ?? {} });
  await api.automations.replace(rule.id, {
    name: rule.name,
    trigger: rule.trigger,
    triggerConfig: rule.triggerConfig,
    conditions: rule.conditions,
    actions: rule.actions,
    isActive: rule.isActive,
    effectiveFrom: rule.effectiveFrom,
    effectiveTo: rule.effectiveTo ?? null,
  });
  await api.mailboxes.setAccount(originalAccountId);
  for (const address of [SHOP_ADDRESS, GMAIL_ADDRESS]) {
    const id = await mailboxIdByAddress(api, address);
    if (id) await api.mailboxes.remove(id);
  }
});

test('the Mailboxes page replaces Mail and lists every mailbox', async ({ page }) => {
  await test.step('Settings leads to "Skrzynki pocztowe"', async () => {
    await page.goto('/settings');
    const row = page.getByText('Skrzynki pocztowe', { exact: true }).first();
    await row.scrollIntoViewIfNeeded();
    await shot(page, 'e2e-01-settings');
    await page.getByRole('link', { name: 'Skrzynki pocztowe' }).first().click();
    await expect(page).toHaveURL(/\/settings\/mailboxes$/);
  });

  await test.step('the page shows the account-email pick and the list', async () => {
    await expect(page.getByRole('heading', { name: 'Skrzynki pocztowe' })).toBeVisible();
    await expect(page.getByText('E-maile kont OpenLinker').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Skrzynki', exact: true })).toBeVisible();
    await shot(page, 'e2e-02-mailboxes');
  });
});

test('adding a mailbox on another server sends a test that arrives', async ({ page, api }) => {
  await page.goto('/settings/mailboxes');
  await page.getByRole('button', { name: 'Dodaj skrzynkę' }).first().click();
  const panel = page.getByRole('dialog');

  await test.step('"Other server" asks for the server, port and login', async () => {
    await panel.getByLabel('Adres e-mail').fill(SHOP_ADDRESS);
    await panel.getByLabel('Nazwa nadawcy').fill('Ogród24');
    await panel.getByText('Inny serwer', { exact: true }).click();
    await panel.getByLabel('Serwer SMTP').fill('mailpit');
    await panel.getByLabel('Port').fill('1025');
    await panel.getByLabel('Login').fill(SHOP_ADDRESS);
    await panel.getByLabel('Hasło', { exact: true }).fill('dowolne-haslo');
    await shot(page, 'e2e-03-add-other-server');
  });

  await test.step('saving sends the test and says where it went', async () => {
    await panel.getByRole('button', { name: 'Zapisz i wyślij test' }).click();
    await expect(panel.getByText('Test wysłany')).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText(adminEmail)).toBeVisible();
    await shot(page, 'e2e-04-test-sent');
    await panel.getByRole('button', { name: 'Gotowe' }).click();
  });

  await test.step('the mailbox is listed as working', async () => {
    const mailbox = (await api.mailboxes.list()).mailboxes.find((m) => m.fromAddress === SHOP_ADDRESS);
    expect(mailbox).toMatchObject({ smtpHost: 'mailpit', lastTestError: null, passwordConfigured: true });
    await expect(page.getByText(SHOP_ADDRESS)).toBeVisible();
  });
});

test('a Gmail mailbox with an account password fails its test and says why', async ({ page }) => {
  await page.goto('/settings/mailboxes');
  await page.getByRole('button', { name: 'Dodaj skrzynkę' }).first().click();
  const panel = page.getByRole('dialog');

  await test.step('the Gmail preset fills the server and asks for an app password', async () => {
    await panel.getByLabel('Adres e-mail').fill(GMAIL_ADDRESS);
    await panel.getByLabel('Nazwa nadawcy').fill('Ogród24');
    await panel.getByText('Gmail lub Google Workspace', { exact: true }).click();
    await expect(panel.getByText('Serwer smtp.gmail.com, port 587. Ustawiamy to sami.')).toBeVisible();
    await panel.getByLabel('Hasło aplikacji').fill('zwykle-haslo');
    await shot(page, 'e2e-05-add-gmail');
  });

  await test.step('the refused login is reported and the mailbox stays saved', async () => {
    await panel.getByRole('button', { name: 'Zapisz i wyślij test' }).click();
    await expect(panel.getByText('Test nie przeszedł')).toBeVisible({ timeout: 60_000 });
    await shot(page, 'e2e-06-test-failed');
    await page.keyboard.press('Escape');
    // The row and the "does not sign in" alert both name the address.
    await expect(page.getByText(GMAIL_ADDRESS, { exact: true }).first()).toBeVisible();
    await shot(page, 'e2e-07-list-with-broken');
  });
});

test('choosing the account-email mailbox saves at once', async ({ page, api }) => {
  await page.goto('/settings/mailboxes');
  await page.getByRole('button', { name: 'Skrzynka dla e-maili kont OpenLinker' }).click();
  await page.getByRole('option', { name: new RegExp(SHOP_ADDRESS.replace(/[+.]/g, '\\$&')) }).click();
  await expect(page.getByText('Zapisano')).toBeVisible();
  await shot(page, 'e2e-08-account-mailbox');
  expect((await api.mailboxes.list()).accountMailboxId).toBe(
    await mailboxIdByAddress(api, SHOP_ADDRESS)
  );
  // An account email names no mailbox, so it must now leave from the one just picked.
  expect(await passwordResetSender(adminEmail)).toBe(SHOP_ADDRESS);
});

test('a connection gets a default mailbox on its own page', async ({ page, api }) => {
  await page.goto(`/connections/${allegro.id}`);
  const card = page.getByTestId('buyer-mailbox-card');

  await test.step('the card shows the default and the rules that use it', async () => {
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByText('Domyślna skrzynka', { exact: true })).toBeVisible();
    await shot(page, 'e2e-09-connection-card');
  });

  await test.step('changing it happens in a side panel', async () => {
    await card.getByRole('button', { name: /domyślną skrzynkę/ }).click();
    const panel = page.getByRole('dialog');
    await panel.getByRole('button', { name: 'Domyślna skrzynka' }).click();
    await page.getByRole('option', { name: new RegExp(SHOP_ADDRESS.replace(/[+.]/g, '\\$&')) }).click();
    await shot(page, 'e2e-10-connection-panel');
    await panel.getByRole('button', { name: 'Zapisz' }).click();
    // Scoped to the visible toast: Radix renders a second, hidden copy for screen readers.
    await expect(page.locator('.toast__description', { hasText: 'Domyślna skrzynka zapisana.' })).toBeVisible();
  });

  await test.step('the default is written into the connection config', async () => {
    const saved = await api.connections.getById(allegro.id);
    const buyerEmails = isRecord(saved.config) ? saved.config.buyerEmails : undefined;
    expect(isRecord(buyerEmails) ? buyerEmails.mailboxId : undefined).toBe(
      await mailboxIdByAddress(api, SHOP_ADDRESS)
    );
    await expect(card.getByText(SHOP_ADDRESS)).toBeVisible();
  });
});

test('a mailbox still in use cannot be deleted, and the dialog says where it is used', async ({
  page,
}) => {
  await page.goto('/settings/mailboxes');
  await page.getByRole('button', { name: `Więcej: ${SHOP_ADDRESS}` }).click();
  await page.getByRole('menuitem', { name: 'Usuń' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Tej skrzynki jeszcze nie można usunąć')).toBeVisible();
  await expect(dialog.getByText('Domyślna skrzynka połączenia Allegro')).toBeVisible();
  await expect(dialog.getByText('E-maile kont OpenLinker')).toBeVisible();
  await shot(page, 'e2e-11-delete-blocked');
  await dialog.getByRole('button', { name: 'Zamknij' }).click();
});

test('a rule picks the sender per connection, including "No mailbox"', async ({ page, api }) => {
  await page.goto('/automations/order.shipped');
  const card = page.locator('article.auto-rule', {
    hasText: 'E-mail do kupującego: zamówienie wysłane',
  });

  await test.step('the seeded buyer-email rule opens in the editor', async () => {
    await card.getByRole('button', { name: 'Więcej akcji' }).click();
    await page.getByRole('menuitem', { name: 'Edytuj', exact: true }).click();
  });

  const dialog = page.getByRole('dialog');
  await test.step('each connection starts on its default and can be switched off', async () => {
    const sender = dialog.getByRole('combobox', { name: 'Nadawca dla Allegro' });
    await sender.scrollIntoViewIfNeeded();
    await expect(sender.locator('option:checked')).toHaveText(`Domyślna połączenia (${SHOP_ADDRESS})`);
    await sender.selectOption({ label: 'Brak skrzynki (nie wysyłaj)' });
    await expect(dialog.getByText('Kupujący z Allegro nie dostaną tego e-maila.')).toBeVisible();
    await shot(page, 'e2e-12-rule-sender');
  });

  await test.step('the choice is saved on the rule', async () => {
    await dialog.getByRole('button', { name: 'Zapisz regułę' }).click();
    await expect(dialog).toBeHidden();
    const saved = await api.automations.getById(rule.id);
    const step = saved.actions.find(
      (a): a is Record<string, unknown> => isRecord(a) && a.action === 'send-email'
    );
    expect(step?.senders).toEqual({ [allegro.id]: 'none' });
    expect(step?.buyerEmailTemplate).toBe('shipped');
  });
});
