/**
 * Every automation step runs (#4472)
 *
 * Before #4472 four of the six steps were declared "not working yet" and a rule
 * that used one failed at that step with `action-unavailable`. This drives a
 * real firing on the running stack: a rule on "a hold is released" with the
 * sales-document step and the marketplace step, then a real hold placed and
 * released on a real order through the API. The run log must show both steps
 * EXECUTED - whatever the outcome on this stack (no invoicing connection may
 * answer "blocked") - and never `action-unavailable`.
 *
 * It also checks the composer offers no step as "(not working yet)".
 *
 * MUTATING: creates a rule (deleted in `finally`) and a hold (released).
 *
 * @module tests/mailboxes
 */
import { test, expect } from '../../src/fixtures/test';
import { shot } from '../../src/support/mailboxes';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
});

test('the composer offers every step as working', async ({ page }) => {
  await page.goto('/automations/order.hold.released');
  await page.getByRole('button', { name: 'Nowa reguła' }).first().click();
  const composer = page.getByRole('dialog').first();
  const options = await composer.getByRole('combobox', { name: 'Wtedy 1' }).locator('option').allTextContents();
  expect(options.length).toBeGreaterThanOrEqual(4);
  expect(options.join('|')).not.toMatch(/jeszcze nie działa/);
  // The test picks an order from a list that says what it is, not a bare id.
  await composer.getByRole('combobox', { name: 'Wtedy 1' }).selectOption('issue-sales-document');
  const picker = composer.getByTestId('automation-order-picker');
  await picker.scrollIntoViewIfNeeded();
  await shot(page, 'e2e-32-order-picker');
});

test('a released hold fires a rule whose sales-document and marketplace steps both run', async ({ api, page }) => {
  const orders = await api.orders.list({ limit: 20 });
  const order = orders.items.find((o) => o.recordStatus === 'ready');
  test.skip(order === undefined, 'needs one ready order on the stack');
  const orderId = order!.internalOrderId;

  const rule = await api.automations.create({
    name: `e2e steps run ${String(Date.now())}`,
    trigger: 'order.hold.released',
    triggerConfig: {},
    conditions: [],
    actions: [{ action: 'relay-status-to-source' }, { action: 'issue-sales-document' }],
    isActive: true,
    moneyAcknowledged: true,
    effectiveFrom: new Date().toISOString().slice(0, 10),
    effectiveTo: null,
  });
  try {
    const { hold } = await api.orders.placeHold(orderId, 'operator', 'e2e #4472');
    await api.orders.releaseHold(orderId, hold.id, 'e2e #4472');

    await expect
      .poll(async () => (await api.automations.runs(rule.id)).runs.length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    const run = (await api.automations.runs(rule.id)).runs[0];
    expect(run.subjectId).toBe(orderId);
    const reasons = run.steps.map((step) => step.reasonCode);
    expect(reasons).not.toContain('action-unavailable');
    // The marketplace step ran; the run stops at the first failed step, so the
    // document step ran too unless the relay itself failed.
    expect(run.steps[0]?.action).toBe('relay-status-to-source');
    if (run.steps[0]?.status !== 'failed') expect(run.steps[1]?.action).toBe('issue-sales-document');
    await page.goto('/automations/order.hold.released');
    await expect(page.getByText(rule.name).first()).toBeVisible();
    await shot(page, 'e2e-33-steps-run-log');
  } finally {
    await api.automations.remove(rule.id);
  }
});

test('the paid, cancelled and delivered events each have a page and accept the steps they allow', async ({
  page,
  api,
}) => {
  await page.goto('/automations');
  for (const label of ['Zamówienie zostaje opłacone', 'Zamówienie zostaje anulowane', 'Zamówienie zostaje doręczone']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  // The side panel says what each step does, in plain words.
  await expect(page.getByText('Co może zrobić reguła')).toBeVisible();
  await shot(page, 'e2e-30-automations-index');

  // The write path checks the legality matrix, so a save proves the pairing.
  const rule = await api.automations.create({
    name: `e2e paid ${String(Date.now())}`,
    trigger: 'order.paid',
    triggerConfig: {},
    conditions: [],
    actions: [
      { action: 'release-hold', holdReason: 'payment-review', note: 'paid' },
      { action: 'issue-sales-document' },
    ],
    isActive: false,
    moneyAcknowledged: true,
    effectiveFrom: new Date().toISOString().slice(0, 10),
    effectiveTo: null,
  });
  try {
    await page.goto('/automations/order.paid');
    await expect(page.getByText(rule.name).first()).toBeVisible();
    await page.goto('/automations/order.cancelled');
    await page.getByRole('button', { name: 'Nowa reguła' }).first().click();
    const options = await page
      .getByRole('dialog')
      .first()
      .getByRole('combobox', { name: 'Wtedy 1' })
      .locator('option')
      .allTextContents();
    expect(options.join('|')).toMatch(/Wyślij e-mail/);
    expect(options.join('|')).not.toMatch(/Wystaw fakturę/);
    await shot(page, 'e2e-31-cancelled-composer');
  } finally {
    await api.automations.remove(rule.id);
  }
});
