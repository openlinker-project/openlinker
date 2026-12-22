/**
 * G06 buyer emails - every UI state, one screenshot each (#3556)
 *
 * Drives the real app (#3555) to the six buyer-email states and saves a
 * screenshot of each to `screenshots/g06/`:
 *   - `list`, `list-loading`, `editor`, `editor-sent` on Settings -> Buyer emails;
 *   - `order-suppressed`, `order-bounced` on the order detail panel.
 *
 * The settings states run against the real API, and the test send really
 * goes through the stack's mailer (the console mailer counts). Nothing is
 * saved: the editor is left without "Save changes", so the connection and the
 * rules stay as they were.
 *
 * The two order states render a STUBBED `GET /orders/:id/buyer-emails`: a
 * real bounce needs a mail server that refuses the address, which the dev
 * stack does not have. The stub only feeds the panel; that real outcomes are
 * recorded is covered by `golden-paths.spec.ts`.
 *
 * @module tests/oms-mvp/g06
 */
import { test, expect } from '../../../src/fixtures/test';
import { shot } from '../../../src/support/shot';

const FOLDER = 'g06';

function deliveryRow(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: `stub-${String(overrides.outcome)}-${String(overrides.templateKey)}`,
    connectionId: 'stub-connection',
    templateKey: 'order-confirmed',
    subjectRef: 'stub-order',
    outcome: 'sent',
    suppressionReason: null,
    suppressionMessage: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test.describe('G06 buyer emails - UI states (#3556)', () => {
  test('editor: content, preview and a real test send (#4472)', async ({ page }, testInfo) => {
    // #4472: buyer emails moved from Settings into Automations; the old list is a redirect.
    await page.goto('/settings/buyer-emails');
    await expect(page).toHaveURL(/\/automations$/);

    await page.goto('/automations/emails/shipped');
    const editor = page.getByTestId('buyer-email-editor');
    await expect(editor).toBeVisible();
    const preview = page.getByTestId('buyer-email-preview');
    await expect(preview).toBeVisible();
    await shot(page, testInfo, 'm21-editor', FOLDER);

    const send = page.getByTestId('buyer-email-test-send');
    test.skip((await send.count()) === 0, 'no channel sends the "shipped" email on this stack');
    await page.getByTestId('buyer-email-test-to').fill('g06-e2e@example.com');
    await send.click();
    await expect(page.getByTestId('buyer-email-test-sent')).toContainText('g06-e2e@example.com');
    await shot(page, testInfo, 'm21-editor-sent', FOLDER);
  });

  test('order: suppressed with its reason, and bounced distinct from sent', async ({ page, api }, testInfo) => {
    const orders = await api.orders.list({ limit: 1 });
    const order = orders.items.at(0);
    test.skip(!order, 'needs at least one order on the stack');
    const orderUrl = `/orders/${encodeURIComponent(order!.internalOrderId)}`;
    const historyRoute = `**/orders/${order!.internalOrderId}/buyer-emails`;

    // order-suppressed
    await page.route(historyRoute, (route) =>
      route.fulfill({
        json: [
          deliveryRow({
            outcome: 'suppressed',
            suppressionReason: 'emails-off-for-connection',
            suppressionMessage: "Buyer emails are off for this order's connection.",
          }),
        ],
      })
    );
    await page.goto(orderUrl);
    const panel = page.getByTestId('order-buyer-emails');
    await expect(panel).toHaveAttribute('data-mk-state', 'order-suppressed');
    await expect(page.getByTestId('order-buyer-email-reason')).toContainText(
      "Buyer emails are off for this order's connection."
    );
    await shot(panel, testInfo, 'm21-order-suppressed', FOLDER);
    await page.unroute(historyRoute);

    // order-bounced
    await page.route(historyRoute, (route) =>
      route.fulfill({
        json: [
          deliveryRow({ outcome: 'sent' }),
          deliveryRow({ outcome: 'bounced', templateKey: 'shipped' }),
        ],
      })
    );
    await page.reload();
    await expect(panel).toHaveAttribute('data-mk-state', 'order-bounced');
    const outcomes = await page
      .getByTestId('order-buyer-email-row')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-outcome')));
    expect(outcomes).toEqual(['sent', 'bounced']);
    await expect(page.getByTestId('order-buyer-email-bounce')).toBeVisible();
    await shot(panel, testInfo, 'm21-order-bounced', FOLDER);
  });
});
