/**
 * Mailboxes (#4472)
 *
 * One list of mailboxes OpenLinker sends from, end to end and in Polish: the
 * Settings row, the Mailboxes page (add through the "Other server" path and
 * through the Gmail preset, the test send, the account-email pick), the
 * connection's default mailbox, the refused delete of a mailbox still in use,
 * and the buyer email's own editor in Automations (#4472 follow-up): the
 * Channels tab (one sender for many channels, one channel switched off), the
 * test send from the address the preview shows, and the save.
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
import { ensureUserEmail, latestMailTo, passwordResetSender, shot } from '../../src/support/mailboxes';

const SHOP_ADDRESS = `obsluga+${String(Date.now())}@ogrod24.pl`;
const GMAIL_ADDRESS = `sklep+${String(Date.now())}@ogrod24.pl`;
const SHIPPING_ADDRESS = `wysylka+${String(Date.now())}@kwiatowy.pl`;
const TEST_TO = `test+${String(Date.now())}@example.com`;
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

/** The rule's full replace with new per-connection senders on its buyer-email step. */
function writeInput(source: AutomationRuleView, senders: Record<string, string>) {
  return {
    name: source.name,
    trigger: source.trigger,
    triggerConfig: source.triggerConfig,
    conditions: source.conditions,
    actions: source.actions.map((action) =>
      isRecord(action) && 'buyerEmailTemplate' in action ? { ...action, senders } : action,
    ),
    isActive: source.isActive,
    effectiveFrom: source.effectiveFrom,
    effectiveTo: source.effectiveTo ?? null,
  };
}

async function mailboxIdByAddress(api: ApiClient, address: string): Promise<string | undefined> {
  return (await api.mailboxes.list()).mailboxes.find((m) => m.fromAddress === address)?.id;
}

/** The shipping mailbox two tests share, created once (#4472). */
async function ensureShippingMailbox(api: ApiClient): Promise<string> {
  const existing = await mailboxIdByAddress(api, SHIPPING_ADDRESS);
  if (existing) return existing;
  const created = await api.mailboxes.create({
    fromAddress: SHIPPING_ADDRESS,
    fromName: 'Kwiatowy wysyłka',
    smtpHost: 'mailpit',
    smtpPort: 1025,
    smtpSecure: false,
    smtpUser: 'wysylka',
    password: 'mailpit-accepts-any',
  });
  return created.id;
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
  for (const address of [SHOP_ADDRESS, GMAIL_ADDRESS, SHIPPING_ADDRESS]) {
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

test('a connection gets a default address and other named addresses on its own page', async ({ page, api }) => {
  const shippingId = await ensureShippingMailbox(api);
  await page.goto(`/connections/${allegro.id}`);
  const card = page.getByTestId('buyer-mailbox-card');

  await test.step('the card shows the default and the rules that use it', async () => {
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByText('Adres domyślny', { exact: true })).toBeVisible();
    await shot(page, 'e2e-09-connection-card');
  });

  await test.step('the side panel sets the default and adds a "Shipping" address', async () => {
    await card.getByRole('button', { name: /adresy/ }).click();
    const panel = page.getByRole('dialog');
    await panel.getByRole('button', { name: 'Adres domyślny' }).click();
    // The rows' native selects list the same address, so only the dropdown's own option counts.
    await page.locator('[role="option"]', { hasText: SHOP_ADDRESS }).click();
    // The connection may already list addresses (demo data), so the new row comes last.
    const existing = await panel.locator('li[data-testid^="connection-address-"]').count();
    await panel.getByTestId('connection-address-add').click();
    const row = panel.getByTestId(`connection-address-${String(existing)}`);
    await row.getByRole('combobox', { name: 'Do czego służy' }).click();
    await page.getByRole('option', { name: 'Wysyłka', exact: true }).click();
    await row.getByRole('combobox', { name: /^Skrzynka/ }).selectOption(shippingId);
    await shot(page, 'e2e-10-connection-panel');
    await panel.getByRole('button', { name: 'Zapisz' }).click();
    // Scoped to the visible toast: Radix renders a second, hidden copy for screen readers.
    await expect(page.locator('.toast__description', { hasText: 'Adresy zapisane.' })).toBeVisible();
  });

  await test.step('both are written into the connection config and shown on the card', async () => {
    const saved = await api.connections.getById(allegro.id);
    const buyerEmails = isRecord(saved.config) ? saved.config.buyerEmails : undefined;
    expect(isRecord(buyerEmails) ? buyerEmails.mailboxId : undefined).toBe(
      await mailboxIdByAddress(api, SHOP_ADDRESS)
    );
    expect(isRecord(buyerEmails) ? buyerEmails.addresses : undefined).toContainEqual({
      mailboxId: shippingId,
      label: 'shipping',
    });
    await expect(card.getByText(SHOP_ADDRESS)).toBeVisible();
    await expect(card.getByTestId('buyer-mailbox-addresses')).toContainText('Wysyłka');
    await expect(card.getByTestId('buyer-mailbox-addresses')).toContainText(SHIPPING_ADDRESS);
    await shot(page, 'e2e-10b-connection-addresses');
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

test('buyer emails live in Automations: the Settings page is gone', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByText('E-maile do kupujących', { exact: true })).toHaveCount(0);
  await page.goto('/settings/buyer-emails');
  await expect(page).toHaveURL(/\/automations$/);
});

test('a buyer email opens from its automation card in the email editor', async ({ page, api }) => {
  // Every channel on its default, so the editor starts from a known state.
  await api.automations.replace(rule.id, writeInput(rule, {}));
  await page.goto('/automations/order.shipped');
  const card = page.locator('article.auto-rule', { hasText: 'E-mail do kupującego: zamówienie wysłane' });
  await expect(card.getByTestId('automation-rule-edit-email')).toBeVisible();
  await shot(page, 'e2e-12-automation-card');

  await card.getByTestId('automation-rule-edit-email').click();
  await expect(page).toHaveURL(/\/automations\/emails\/shipped$/);
  await expect(page.getByRole('heading', { name: 'Zamówienie wysłane' })).toBeVisible();
  await expect(page.getByTestId('buyer-email-preview')).toBeVisible();
  await shot(page, 'e2e-13-editor-content');
});

test('the Channels tab sets the sender per channel, for many at once, and switches one off (the rule leaves that channel)', async ({
  page,
  api,
}) => {
  const shipping = { id: await ensureShippingMailbox(api) };
  // The channel lists it as its "Shipping" address, so a rule may send from it (#4472).
  const current = await api.connections.getById(allegro.id);
  const config = isRecord(current.config) ? current.config : {};
  const buyerEmails = isRecord(config.buyerEmails) ? config.buyerEmails : { enabled: false, templates: {} };
  await api.connections.update(allegro.id, {
    config: {
      ...config,
      buyerEmails: {
        ...buyerEmails,
        addresses: [{ mailboxId: shipping.id, label: 'shipping' }],
      },
    },
  });
  await page.goto('/automations/emails/shipped');
  await page.getByTestId('buyer-email-tab-channels').click();
  const channels = page.getByTestId('buyer-email-channels');
  await expect(channels.getByTestId(`buyer-email-channel-${allegro.id}`)).toBeVisible();
  await shot(page, 'e2e-14-channels');

  await test.step('select every channel and send each from its own "Shipping" address', async () => {
    await channels.getByRole('checkbox', { name: 'Zaznacz widoczne kanały' }).check();
    await page.getByTestId('buyer-email-channels-set-address').click();
    await page.getByRole('menuitem', { name: 'Wysyłka każdego kanału' }).click();
    await expect(channels.getByTestId(`buyer-email-channel-from-${allegro.id}`)).toHaveValue(shipping.id);
    await expect(channels.getByText('Zmieniony dla tego e-maila').first()).toBeVisible();
    await shot(page, 'e2e-15-channels-bulk');
  });

  await test.step('switch Allegro off', async () => {
    await page.getByRole('button', { name: 'Odznacz' }).click();
    await channels.getByTestId(`buyer-email-channel-switch-${allegro.id}`).click();
    await expect(
      channels.getByTestId(`buyer-email-channel-${allegro.id}`).getByText('Nie wysyła', { exact: true }),
    ).toBeVisible();
    await shot(page, 'e2e-16-channel-off');
  });

  await test.step('on a phone the table becomes cards', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'e2e-17-channels-phone');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  // With only one order-taking channel, switch Allegro back on and give it the new address,
  // so the test send and the save still have a sending channel to check.
  const othersSending = await channels.getByRole('switch', { checked: true }).count();
  if (othersSending === 0) {
    await channels.getByTestId(`buyer-email-channel-switch-${allegro.id}`).click();
    await channels.getByTestId(`buyer-email-channel-from-${allegro.id}`).selectOption(shipping.id);
  }

  await test.step('the test send leaves from the address the preview shows, as formatted html', async () => {
    await page.getByTestId('buyer-email-tab-content').click();
    await expect(page.getByTestId('buyer-email-preview-from')).toContainText(SHIPPING_ADDRESS);
    await page.getByTestId('buyer-email-test-to').fill(TEST_TO);
    await page.getByTestId('buyer-email-test-send').click();
    await expect(page.getByTestId('buyer-email-test-sent')).toContainText(TEST_TO);
    await shot(page, 'e2e-18-test-sent');
    const mail = await latestMailTo(TEST_TO);
    expect(mail.from).toBe(SHIPPING_ADDRESS);
    expect(mail.html).toContain('<p>');
    expect(mail.text).not.toContain('<p>');
    expect(mail.subject).not.toContain('{');
  });

  await test.step('saving writes the senders and the formatted body on the rule', async () => {
    await page.getByTestId('buyer-email-save').click();
    await expect(page.getByText('Zapisano.')).toBeVisible();
    await shot(page, 'e2e-19-saved');
    const saved = await api.automations.getById(rule.id);
    const step = saved.actions.find(
      (a): a is Record<string, unknown> => isRecord(a) && a.action === 'send-email'
    );
    expect(step?.buyerEmailTemplate).toBe('shipped');
    expect(step?.bodyFormat).toBe('html');
    expect(String(step?.body)).toMatch(/^<p>/);
    const senders = (step?.senders ?? {}) as Record<string, string>;
    // A channel switched off leaves the rule's channel list; it is never written as a sender.
    expect(Object.values(senders).every((v) => v === shipping.id)).toBe(true);
    const scope = saved.conditions.find(
      (c): c is Record<string, unknown> => isRecord(c) && c.field === 'sourceConnection'
    );
    if (othersSending === 0) expect(scope).toBeUndefined();
    else expect(scope?.value).not.toContain(allegro.id);
  });
});
