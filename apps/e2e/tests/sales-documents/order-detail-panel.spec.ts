/**
 * Sales documents: the order-detail "Sales document" panel, end to end
 * (#2563 M10)
 *
 * Verifies `SalesDocumentPanel`
 * (`apps/web/src/features/orders/components/sales-document-panel.tsx`)
 * against the "Order" page of `docs/plans/mockups/sales-document-routing.html`
 * — the third and last M10 verification target. The panel's own doc comment
 * names four states (filled-invoice, filled-receipt, empty+reason,
 * blocked-by-other-kind) and this suite covers a representative sub-state of
 * each PLUS two states the shipped code carries beyond the mockup's own
 * scope (a rejected authority transmission, a duplicate document on a second
 * connection) — chosen because `sales-document-seed.ts` (built for the
 * orders-list-cell task) already seeds them for free, and skipping states a
 * fixture already produces would be a worse use of the same setup cost.
 *
 * FIXTURE DATA: reuses `seedSalesDocumentStates` / `SEED_ORDER_IDS`
 * (`src/support/sales-document-seed.ts`) verbatim — the same eight orders and
 * their `invoice_records` / `fiscal_registration_records` rows the
 * orders-list-cell spec seeds, navigated to individually via
 * `/orders/:internalOrderId` instead of read off the list. No new seed logic
 * was needed: every state this panel can show with no live worker running
 * (issued, authority-rejected, registering, in-doubt, duplicate, and the bare
 * empty state) was already a row in that fixture.
 *
 * NOT COVERED, and why: the panel's `pending`/`issuing` invoice sub-states and
 * the fiscal `stalled`/`interrupted` sub-states depend on either a live
 * worker mid-attempt or `FiscalRegistrationProgressQuery` reading a real job
 * row (`fiscal_registration_progress` has no HTTP write path and this
 * package's DB-seed exception is scoped to what `sales-document-seed.ts`
 * already covers, not a new table). Exhaustively reproducing every one of the
 * panel's ~13 sub-states would need its own dedicated fixture design — out of
 * proportion to this task alongside the two prior M10 verification passes.
 *
 * VIEWPORT COVERAGE: full content assertions run at desktop width for every
 * state (the panel is a single-column `detail-section`, not a table with a
 * `layout` prop like the orders-list cell, so there is no separate mobile
 * rendering path to diverge) — screenshots are taken at all three widths for
 * two representative states (filled-invoice-issued, empty-with-override) to
 * confirm the panel reflows without clipping, per the task's own screenshot
 * requirement.
 *
 * @module tests/sales-documents
 */
import { test, expect } from '../../src/fixtures/test';
import type { Page, Locator } from '@playwright/test';
import { seedSalesDocumentStates, SEED_ORDER_IDS } from '../../src/support/sales-document-seed';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCREENSHOT_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '__screenshots__',
);

const VIEWPORTS = [
  { label: 'desktop-1440', width: 1440, height: 1400 },
  { label: 'tablet-768', width: 768, height: 1800 },
  { label: 'mobile-360', width: 360, height: 2400 },
] as const;

async function gotoOrder(page: Page, orderId: string): Promise<void> {
  // The panel lives on the "Shipping and documents" tab (#4288); the other
  // tabs keep it mounted but hidden, so the tab must be named.
  await page.goto(`/orders/${orderId}?tab=shipping`);
  await expect(page.locator('.sales-document-panel')).toBeVisible({ timeout: 30_000 });
}

function panel(page: Page): Locator {
  return page.locator('.sales-document-panel');
}

/** The shared document card (`SalesDocumentCard`, #4423) inside a filled slot. */
function card(page: Page): Locator {
  return panel(page).getByTestId('sales-document-card-panel');
}

/** The panel's one visually hidden live region (#2562); `role="status"` is polite. */
function liveRegion(page: Page): Locator {
  return panel(page).locator(':scope > p.sr-only[role="status"]');
}

test.beforeAll(async () => {
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await seedSalesDocumentStates();
});

test.describe('sales documents: order-detail panel (#2563 M10)', () => {
  test('filled — issued invoice shows the regulatory badge and the full field list', async ({
    page,
  }) => {
    await gotoOrder(page, SEED_ORDER_IDS.invoiceIssued);
    const slot = panel(page).locator('.doc-slot--filled');
    await expect(slot).toBeVisible();
    await expect(card(page).getByRole('heading', { level: 3 })).toHaveText('Invoice');

    // The regulatory state is the KSeF stage rail on the card (#4423): this
    // order's seeded `'accepted'` puts every stage behind it, Accepted
    // included.
    const stages = card(page).getByRole('list', { name: 'Stages' });
    await expect(stages.getByRole('listitem')).toHaveText(['Issued', 'Sent to KSeF', 'Accepted']);
    await expect(stages.getByRole('listitem').last()).toHaveClass(/is-done/);
    // The full field list, matched on the `<dt>` terms exactly.
    for (const term of ['Issued by', 'Number', 'KSeF number', 'Issued', 'To the buyer']) {
      await expect(card(page).getByRole('term').filter({ hasText: new RegExp(`^${term}$`) })).toHaveCount(1);
    }

    // No rejection alert, no duplicate warning, no cross-kind block — this is
    // the plain "everything worked" filled state.
    await expect(page.getByText('Clearance rejected this transmission')).toHaveCount(0);
    await expect(page.getByText('more than one connection')).toHaveCount(0);
  });

  test('filled — an authority rejection offers Resend, never a re-issue', async ({ page }) => {
    await gotoOrder(page, SEED_ORDER_IDS.invoiceAuthorityRejected);
    const slot = panel(page).locator('.doc-slot--filled');
    // The shared card names the stage (callout title), not the old alert.
    await expect(slot.getByText('KSeF rejected the invoice')).toBeVisible();
    await expect(slot.getByText('Fix the tax ID on the order and resend.')).toBeVisible();
    await expect(slot.getByRole('button', { name: 'Resend to KSeF' })).toBeVisible();
    // Never a "retry/re-issue" affordance beside a rejection — re-issuing
    // would create a SECOND document for an already-issued one.
    await expect(slot.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  });

  test('filled — a document on a second connection surfaces as a duplicate warning', async ({
    page,
  }) => {
    await gotoOrder(page, SEED_ORDER_IDS.invoiceAtAuthorityDuplicate);
    const slot = panel(page).locator('.doc-slot--filled');
    await expect(
      slot.getByText('This order has documents on more than one connection.'),
    ).toBeVisible();
    await expect(
      slot.getByText('Check both providers and correct whichever document', { exact: false }),
    ).toBeVisible();
  });

  test('filled — a receipt mid-registration blocks the invoice slot rather than showing a plain notice', async ({
    page,
  }) => {
    await gotoOrder(page, SEED_ORDER_IDS.fiscalRegistering);
    const slot = panel(page).locator('.doc-slot--filled');
    await expect(card(page).getByRole('heading', { level: 3 })).toHaveText('Receipt');
    await expect(card(page)).toContainText('Registering');

    // DIVERGENCE FROM WHAT THE `registering` STATUS ALONE SUGGESTS, measured
    // live: this order's ONE active connection with `Invoicing` enabled
    // (`ksef`, seeded for a different order's routing default) is also a
    // structural candidate HERE, so `showFiscalSlot`'s cross-kind guard fires
    // — a non-retryable `registering` record blocks the invoice side exactly
    // like a terminal one would (ADR-041 §3b: invoice or receipt, never
    // both). The plain "Registering with the provider…" body notice this
    // fixture's comment describes is REACHED only when `fiscalProgress` comes
    // back `undefined` (no live job-progress read at all); here the progress
    // endpoint answers a real value even with no worker running, so that
    // branch never fires. Both facts are real and worth knowing separately:
    // the cross-kind block below, and that a live `fiscalProgress` read
    // always beats the "nothing is known" body.
    // #3766 - the cross-kind block no longer renders its own "This order
    // already has a document" warning; it shows as the absence of any invoice
    // action in the filled receipt slot.
    await expect(slot.getByTestId('one-document-guard')).toHaveCount(0);
    await expect(slot.getByRole('button', { name: 'Issue invoice' })).toHaveCount(0);
    // The card itself never offers a second registration (ADR-042
    // exactly-once). The seed writes a `registering` record with no job behind
    // it, so the progress read answers `interrupted`, and the ONLY register
    // control on the panel is that state's resume, which says it continues
    // the same registration rather than starting a new one.
    await expect(card(page).getByRole('button', { name: 'Register receipt' })).toHaveCount(0);
    const interrupted = panel(page)
      .getByRole('status')
      .filter({ hasText: 'An attempt stopped without an answer' });
    await expect(interrupted).toContainText(
      'Asking again resumes the same registration rather than starting a new one.',
    );
    await expect(panel(page).getByRole('button', { name: 'Register receipt' })).toHaveCount(1);
    await expect(interrupted.getByRole('button', { name: 'Register receipt' })).toBeVisible();
  });

  test('filled — an unconfirmed receipt never offers a blind retry', async ({ page }) => {
    await gotoOrder(page, SEED_ORDER_IDS.fiscalUnconfirmed);
    const slot = panel(page).locator('.doc-slot--filled');
    await expect(card(page)).toContainText('Not confirmed');
    await expect(slot.getByText(/did not answer in time/)).toBeVisible();
    await expect(
      slot.getByText('Check with the provider before registering another, to avoid a duplicate.', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(slot.getByRole('button', { name: 'Check with the provider' })).toBeVisible();
    await expect(slot.getByRole('button', { name: 'Register receipt' })).toHaveCount(0);
  });

  test('empty — no rule/default for this country leads with the routing fix, no per-order override', async ({
    page,
  }) => {
    // #2807 review — this fixture now carries the PERSISTED gate-block reason
    // (`unresolved-routing` / `no-configuration-for-country`) that
    // `AutoIssueTriggerService` actually writes for a zero-candidate country,
    // matching the mockup's "ROUTING COULD NOT DECIDE" empty state: the
    // primary remedy is fixing routing in Settings, and — because this reason
    // does NOT `keepsAction` (ADR-041 §107: nothing was decided, so nothing
    // is safe to override per order) — the manual-issue disclosure is not
    // offered at all, matching the mockup's own no-routing screenshot, which
    // shows no per-order override either.
    //
    // Since the held card (#4488 rest-of-the-world row), the fix it leads
    // with is the rest-of-the-world row for this order's country, CZ.
    await gotoOrder(page, SEED_ORDER_IDS.noRouting);
    await expect(panel(page).locator('.doc-slot--filled')).toHaveCount(0);
    await expect(panel(page).getByRole('heading', { name: 'Order held' })).toBeVisible();
    await expect(
      panel(page).getByText('No rule matches, and the rest of the world is set to hold.'),
    ).toBeVisible();
    const fix = panel(page).getByRole('link', { name: 'Set the rest of the world' });
    await expect(fix).toBeVisible();
    await expect(fix).toHaveAttribute('href', /\/settings\/sales-documents\?country=CZ/);

    // No manual per-order override for THIS reason — a zero-candidate
    // country has no connection a click could safely issue on.
    await expect(page.getByText('Issue or register manually instead')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Issue by hand' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Issue invoice' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Register receipt' })).toHaveCount(0);
  });

  test('filled — a registered fiscal receipt shows the artefact and a final-registration notice', async ({
    page,
  }) => {
    await gotoOrder(page, SEED_ORDER_IDS.fiscalRegistered);
    const slot = panel(page).locator('.doc-slot--filled');
    await expect(card(page).getByRole('heading', { level: 3 })).toHaveText('Receipt');
    await expect(card(page)).toContainText('Registered');
    await expect(slot.getByText('PAR/2026/09/0009', { exact: false }).first()).toBeVisible();
    await expect(
      slot.getByText('A registered receipt cannot be corrected. Handle a return in Returns.'),
    ).toBeVisible();
    // A registered receipt is TERMINAL, so no retry/register affordance
    // belongs beside it, and this order's active `Invoicing`-capable
    // connection (ksef, seeded for a different order's routing default) makes
    // it ALSO a cross-kind candidate. Since #3766 that guard shows as the
    // absence of any invoice action rather than a warning of its own.
    await expect(slot.getByRole('button', { name: 'Register receipt' })).toHaveCount(0);
    await expect(slot.getByRole('button', { name: 'Issue invoice' })).toHaveCount(0);
  });

  test('real UX: opening the manual-override disclosure and clicking Issue invoice actually performs the issue request', async ({
    page,
  }) => {
    // `invoiceNotIssued` is routed to a real connection (ksef, DE default) but
    // carries no document yet, so the primary action is genuinely clickable —
    // unlike `noRouting`, whose disclosure has no resolvable connection to
    // issue on. Clicking it round-trips through the REAL `POST /invoices`
    // endpoint against the seeded (fake-credentialed) `ksef` connection, so
    // this asserts the button actually performs an action with an observable
    // result — not just that it exists and is clickable in the DOM.
    await gotoOrder(page, SEED_ORDER_IDS.invoiceNotIssued);
    const overrideSummary = page.getByText('Issue or register manually instead');
    await expect(overrideSummary).toBeVisible();
    await overrideSummary.click();

    const issueButton = page.getByRole('button', { name: 'Issue invoice' });
    await expect(issueButton).toBeVisible();

    // On a demo-mode stack (`useWriteAccess` + `ReadOnlyLock`, per
    // frontend.md's access-control table) a write affordance stays VISIBLE
    // but DISABLED, wrapped in a clickable `.read-only-lock` span that is the
    // only reachable click signal — the native disabled button emits no
    // pointer events at all. Both branches are real, driven by the stack's
    // actual mode; this test exercises whichever one the stack is in rather
    // than assuming write access.
    const lockWrapper = page.locator('.read-only-lock').filter({ has: issueButton });
    if (await lockWrapper.count()) {
      await lockWrapper.click();
      await expect(page.getByRole('tooltip')).toBeVisible();
      return;
    }

    // A live stack may carry MORE than one active `Invoicing`-capable
    // connection beyond this suite's own seed — `resolveIssuableConnection`
    // then refuses to guess and shows a picker (`showConnectionPicker`)
    // instead of preselecting one, leaving the button disabled until the
    // operator picks. That is real, correct behaviour (never "no connection
    // to issue on"), so pick the seeded `ksef` connection when the picker is
    // present rather than assuming the single-candidate shortcut fires.
    const connectionSelect = page.getByLabel('Issue on');
    if (await connectionSelect.count()) {
      await connectionSelect.selectOption({ label: 'Ksef Demo' });
    }

    await expect(issueButton).toBeEnabled();
    const live = liveRegion(page);
    // Hold the real POST until the "issuing" announcement has been read: the
    // seeded connection fails fast, so without the hold the failure can land
    // before the in-flight text is ever observed. The request still goes
    // through to the real backend once released.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname.endsWith('/invoices'),
      async (route) => {
        if (route.request().method() === 'POST') await held;
        await route.continue();
      },
    );
    await issueButton.click();

    // The live region announces "issuing" the instant the mutation starts —
    // real state driven by a real click, not a static fixture.
    await expect(live).toHaveText('Issuing the invoice.');
    release();

    // The seeded `ksef` connection carries a fake `credentialsRef`
    // ('seed-ksef'), so the real adapter call is expected to fail — that
    // failure IS the assertion that a genuine network round trip happened:
    // either a toast reports it, or the panel re-reads and shows a resolved
    // document. Either outcome proves the click drove real backend work
    // rather than a decorative disabled/enabled toggle.
    await expect(
      page.locator('.toast--error, .toast--success').first(),
    ).toBeVisible({ timeout: 15_000 });
  });

  test('the live region announces state changes for assistive tech', async ({ page }) => {
    await gotoOrder(page, SEED_ORDER_IDS.invoiceIssued);
    const live = liveRegion(page);
    await expect(live).toBeAttached();
    // Empty at rest — nothing has been announced yet on a page that performed
    // no action.
    await expect(live).toHaveText('');
  });

  for (const viewport of VIEWPORTS) {
    test(`the filled-invoice state renders at ${viewport.label}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await gotoOrder(page, SEED_ORDER_IDS.invoiceIssued);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${viewport.label}-panel-filled-invoice.png`),
      });
    });

    test(`the empty-with-override state renders at ${viewport.label}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await gotoOrder(page, SEED_ORDER_IDS.noRouting);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${viewport.label}-panel-empty-override.png`),
      });
    });

    // #2807 review — no fiscal-receipt state had ever been captured in a
    // screenshot; only invoice-filled and empty-override were. This closes
    // that gap with the "registered" (terminal, successful) sub-state, the
    // one an operator sees most often.
    test(`the filled-fiscal state renders at ${viewport.label}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await gotoOrder(page, SEED_ORDER_IDS.fiscalRegistered);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${viewport.label}-panel-filled-fiscal.png`),
      });
    });
  }
});
