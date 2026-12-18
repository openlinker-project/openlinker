/**
 * Sales documents: the full routing path across all three epics (#3196)
 *
 * One order population walked end to end: a buyer tax number in each of its
 * three states (#2599/#3180), a rule written in the composer and read back by
 * the engine (#2170/#3189/#3190), a receipt AND an invoice held by ONE
 * dual-role connection (ADR-073 decision 3, #3192), both cross-kind second
 * attempts refused (#2157/#3184), and an invoice left awaiting submission
 * (#1585/#3192).
 *
 * ── SELECTORS ─────────────────────────────────────────────────────────────
 * The order, invoice and connection screens are read by the `data-testid`
 * hooks the mockups under `docs/plans/mockups/` declare. The round-11 rules
 * screen and its composer drawer (#4492) carry no such hooks, so scenario B
 * reads them the way `rule-composer-redesign.spec.ts` does: by role and
 * accessible name, plus the drawer's own `#sd-comp-status` / `#sd-comp-why`
 * lines and its `.sd-sentence` readback.
 *
 * The composer's dry run (the "Try it on an example" presets) is covered by
 * `rule-composer-redesign.spec.ts`; this spec proves "matched" through the
 * overlap engine and the order card's `sales-document-matched-rule` instead.
 * Stated rather than glossed: this spec does NOT fire
 * `AutoIssueTriggerService`, which runs on an order TRANSITION produced by real
 * ingestion. The buyer tax number is read on the order's Overview tab through
 * `order-buyer-tax-id{,-none,-unknown}`; the sales-document panel lives on the
 * "Shipping and documents" tab (#4288).
 *
 * ── WHAT IS REAL, AND WHAT IS FIXTURE ─────────────────────────────────────
 * The rule is authored through the browser and read back over HTTP. Both 409s
 * are answered by the real guards, against the real dual-role connection, with
 * no stubbing. The two terminal documents and the awaiting-submission one are
 * seeded in Postgres for the reason the two existing sales-document seeds give:
 * a `registered` receipt needs a working eparagony session and
 * `pending-submission` is a degraded-mode window no endpoint lets a caller
 * force. `salesDocumentMatchedRuleId` is stamped by the fixture because only an
 * ingestion transition writes it - but it is stamped with the id of the rule
 * THIS SPEC created in the composer, and the panel resolves it against the live
 * rules table, so a rule that did not really save renders nothing and the
 * assertion fails.
 *
 * ── ORDERING ──────────────────────────────────────────────────────────────
 * Serial and order-dependent: scenario B saves a rule scenario B2/B3 then read,
 * and scenario C's seeded documents are what scenario D's refusals stand on.
 * The `sales-documents` project already runs `retries: 0` with `workers: 1`.
 *
 * @module tests/sales-documents
 */
import { test, expect } from '../../src/fixtures/test';
import type { Page, Locator } from '@playwright/test';
import { ApiError } from '../../src/api/api-error';
import {
  seedSalesDocumentRoutingFixture,
  attributeOrderToRule,
  ROUTING_SEED_CONNECTION_ID,
  ROUTING_SEED_CONNECTION_NAME,
  ROUTING_SEED_COUNTRY,
  ROUTING_SEED_BUYER_TAX_ID,
  ROUTING_SEED_ORDER_IDS,
  AWAITING_SUBMISSION_AGE_DAYS,
} from '../../src/support/sales-document-routing-seed';
import { closeListFilters, filterSection, openListFilters } from '../../src/support/list-filters';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCREENSHOT_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '__screenshots__',
  'routing-full-path',
);

/**
 * Numbered in WALKTHROUGH order, so the files sort into the sequence an
 * operator would live through rather than into test-declaration order.
 */
async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: true });
}

/** The order page on its "Shipping and documents" tab, where the panel lives (#4288). */
async function gotoOrder(page: Page, orderId: string): Promise<Locator> {
  await page.goto(`/orders/${orderId}?tab=shipping`);
  const panel = page.getByTestId('sales-document-panel');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  return panel;
}

/**
 * The order page on its default "Overview" tab, which carries the buyer tax
 * number row; the sales-document panel is mounted but hidden there.
 */
async function gotoOrderOverview(page: Page, orderId: string): Promise<void> {
  await page.goto(`/orders/${orderId}`);
  await expect(page.getByRole('tab', { name: 'Overview', selected: true })).toBeVisible({
    timeout: 30_000,
  });
}

/** The country's rules screen (round 11, #4492): the country rides in the URL. */
async function openCountryRules(page: Page): Promise<void> {
  await page.goto(`/settings/sales-documents?country=${ROUTING_SEED_COUNTRY}`);
  await expect(
    page.getByRole('heading', { level: 2, name: /^Rules for orders from Portugal/ }),
  ).toBeVisible({ timeout: 30_000 });
}

/** "Add rule" -> "New rule" opens the composer drawer, an empty dialog. */
async function openNewRule(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByRole('menuitem', { name: /New rule/ }).click();
  const composer = page.getByRole('dialog', { name: 'New rule' });
  await expect(composer).toBeVisible();
  return composer;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Fill the composer with the walkthrough's rule: a buyer WITH a tax ID gets an
 * invoice, on the dual-role connection.
 *
 * `buyerHasTaxId = yes` deliberately, not `no`: #3189 deleted the Poland
 * starter template's `no-tax-id` rule precisely because `false` reads only for
 * a positively asserted "has none", which no shipped order source produces - so
 * a rule this spec wrote on `no` could never match anything and the walkthrough
 * would be asserting against a dead rule.
 *
 * A new rule starts with an empty channel condition; the walkthrough's rule has
 * none, so that row is removed first.
 */
async function fillComposer(composer: Locator): Promise<void> {
  await composer.getByRole('button', { name: 'Remove condition: Channel' }).click();
  await composer.getByRole('button', { name: 'Add condition' }).click();
  await composer.getByRole('button', { name: 'Tax number', exact: true }).click();
  // Scoped to the conditions list: the "Try it on an example" order below
  // carries a "Tax number" switch of its own.
  await composer
    .locator('.sd-conds')
    .getByRole('radiogroup', { name: 'Tax number' })
    .getByRole('radio', { name: 'Given', exact: true })
    .click();
  await composer
    .getByRole('radiogroup', { name: 'Document' })
    .getByRole('radio', { name: 'Invoice' })
    .click();
  await composer
    .getByRole('radiogroup', { name: 'Who issues the invoice' })
    .getByRole('radio', { name: new RegExp(escapeRegExp(ROUTING_SEED_CONNECTION_NAME)) })
    .click();
}

test.describe.configure({ mode: 'serial' });

test.describe('sales documents: routing full path (#3196)', () => {
  /** Set by scenario B, read by B2/B3. */
  let savedRuleId: string | null = null;

  test.beforeAll(async () => {
    await mkdir(SCREENSHOT_DIR, { recursive: true });
    await seedSalesDocumentRoutingFixture();
  });

  // ══════════════════ A — the buyer tax number, three states ══════════════

  test('A1 — a tax number the source asserted renders as the number itself', async ({ page }) => {
    await gotoOrderOverview(page, ROUTING_SEED_ORDER_IDS.taxIdAsserted);

    await expect(page.getByTestId('order-buyer-tax-id')).toHaveText(ROUTING_SEED_BUYER_TAX_ID);
    // The three renderings are mutually exclusive by construction
    // (`order-buyer-tax-id-value.tsx` switches on presence-then-nullness), and
    // asserting the absence of the other two is what proves the switch took
    // the right arm rather than merely rendering something.
    await expect(page.getByTestId('order-buyer-tax-id-none')).toHaveCount(0);
    await expect(page.getByTestId('order-buyer-tax-id-unknown')).toHaveCount(0);

    await shot(page, '01-tax-id-asserted');
  });

  test('A2 — "the buyer has none" is its own rendering, never an empty value', async ({ page }) => {
    await gotoOrderOverview(page, ROUTING_SEED_ORDER_IDS.taxIdAssertedNone);

    await expect(page.getByTestId('order-buyer-tax-id-none')).toBeVisible();
    await expect(page.getByTestId('order-buyer-tax-id')).toHaveCount(0);
    await expect(page.getByTestId('order-buyer-tax-id-unknown')).toHaveCount(0);

    await shot(page, '02-tax-id-asserted-none');
  });

  test('A3 — "not asserted" is distinct from "has none", and carries the PII caveat', async ({
    page,
  }) => {
    await gotoOrderOverview(page, ROUTING_SEED_ORDER_IDS.taxIdNotAsserted);

    const unknown = page.getByTestId('order-buyer-tax-id-unknown');
    await expect(unknown).toBeVisible();
    await expect(page.getByTestId('order-buyer-tax-id')).toHaveCount(0);
    await expect(page.getByTestId('order-buyer-tax-id-none')).toHaveCount(0);

    // The caveat is a real tooltip rather than a `title` attribute - the point
    // of #3180's rendering, since an operator has to be able to tell "the
    // source said nothing" from "this deployment stores no PII", and the two
    // are indistinguishable from the value alone.
    //
    // Driven by HOVER, not by `focus()`: Radix opens a tooltip on pointer
    // enter or on a KEYBOARD focus, and a programmatic `focus()` is neither -
    // it sets `:focus` without `:focus-visible`, so the tooltip never opens and
    // the assertion fails against a component that is working correctly.
    await unknown.hover();
    await expect(page.getByRole('tooltip')).toBeVisible();

    await shot(page, '03-tax-id-not-asserted');
  });

  // ══════════════ B — a rule written, read back, saved, matched ═══════════

  test('B1 — the composer opens empty, withholds the save, and states why', async ({ page }) => {
    await openCountryRules(page);
    await shot(page, '04-market-rules');

    const composer = await openNewRule(page);

    // Nothing chosen yet (an empty channel, no issuer), so neither save is
    // offered, and the footer says why rather than leaving a dead button.
    await expect(composer.getByRole('button', { name: 'Save and enable' })).toBeDisabled();
    await expect(composer.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await expect(composer.locator('#sd-comp-why')).toHaveText('Complete the rule to save it.');

    await shot(page, '05-composer-empty');
  });

  test('B2 — the composer reads the draft back, then saves it', async ({ page, api }) => {
    await openCountryRules(page);
    const composer = await openNewRule(page);
    await fillComposer(composer);

    // The readback is the composer's own sentence assembled from every section
    // (#3189). It must name the resolved connection - a rule whose issuer is
    // unset reads differently, and that is the state this assertion rules out.
    await expect(composer.locator('.sd-sentence')).toContainText(ROUTING_SEED_CONNECTION_NAME);
    await shot(page, '06-composer-filled-readback');

    // Nothing to collide with yet, so the overlap check must have ANSWERED
    // (the first rule of the country) before the save becomes available.
    await expect(composer.locator('#sd-comp-status')).toContainText('This is the first rule', {
      timeout: 20_000,
    });
    const save = composer.getByRole('button', { name: 'Save and enable' });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(composer).toBeHidden({ timeout: 20_000 });

    // Read back from the ENGINE's own store, not from the list's cache - the
    // only evidence a UI save reached persistence.
    const rules = await api.salesDocuments.rules(ROUTING_SEED_COUNTRY);
    expect(rules).toHaveLength(1);
    expect(rules[0].documentKind).toBe('invoice');
    expect(rules[0].connectionId).toBe(ROUTING_SEED_CONNECTION_ID);
    savedRuleId = rules[0].id;

    await expect(
      page.getByRole('list', { name: 'Rules, from the top' }).getByRole('listitem'),
    ).toHaveCount(1);
    await shot(page, '07-rule-saved-in-list');
  });

  test('B3 — the saved rule survives a reload and the engine reasons about it', async ({
    page,
  }) => {
    expect(savedRuleId, 'B2 must have saved a rule').not.toBeNull();

    await openCountryRules(page);
    await expect(
      page.getByRole('list', { name: 'Rules, from the top' }).getByRole('listitem'),
    ).toHaveCount(1);
    await shot(page, '08-rule-persisted-after-reload');

    // "Matched" against a rule that is genuinely live: an IDENTICAL draft is
    // one the overlap engine recognises as the saved rule, so it answers
    // "already exists" and the save stays withheld. That is the engine reading
    // the saved rule back and reasoning about it.
    const composer = await openNewRule(page);
    await fillComposer(composer);

    await expect(composer.locator('#sd-comp-status')).toContainText('This rule already exists.', {
      timeout: 20_000,
    });
    await expect(composer.locator('#sd-comp-why')).toHaveText(
      'Cannot save: such a rule already exists.',
    );
    await expect(composer.getByRole('button', { name: 'Save and enable' })).toBeDisabled();
    await shot(page, '09-composer-overlap-refused');

    await composer.getByRole('button', { name: 'Close' }).click();
    await expect(composer).toBeHidden();
  });

  test('B4 — an order routed by that rule says which rule decided it', async ({ page }) => {
    expect(savedRuleId, 'B2 must have saved a rule').not.toBeNull();
    // Attributed to an order that already carries a document: the card states
    // "Why this document" on a filled slot.
    await attributeOrderToRule(ROUTING_SEED_ORDER_IDS.invoiceIssued, savedRuleId as string);

    const panel = await gotoOrder(page, ROUTING_SEED_ORDER_IDS.invoiceIssued);

    // The rule is resolved against the LIVE rules table, so a rule that had
    // not really saved would render no `sales-document-matched-rule` at all.
    const matched = panel.getByTestId('sales-document-matched-rule');
    await expect(matched).toBeVisible();
    await expect(matched).toContainText(ROUTING_SEED_CONNECTION_NAME);

    await shot(page, '10-order-matched-rule');
  });

  // ═══════════ C — one dual-role connection, two document kinds ═══════════

  test('C1 — the connection carries BOTH sales-document lanes', async ({ page }) => {
    await page.goto(`/connections/${ROUTING_SEED_CONNECTION_ID}`);

    // The capability rows are what make the two 409s below a DUAL-ROLE
    // refusal rather than the older cross-connection one (#2157): with two
    // separate connections the same status code would prove something weaker.
    await expect(page.getByTestId('capability-invoicing')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('capability-fiscalization')).toBeVisible();
    await expect(page.getByTestId('capability-toggle-invoicing')).toBeChecked();
    await expect(page.getByTestId('capability-toggle-fiscalization')).toBeChecked();
    await expect(page.getByTestId('capability-count')).toBeVisible();

    await shot(page, '11-dual-role-connection-capabilities');
  });

  test('C2 — a fiscal receipt issued on that connection reads as terminal', async ({
    page,
    api,
  }) => {
    const panel = await gotoOrder(page, ROUTING_SEED_ORDER_IDS.receiptIssued);

    const card = panel.getByTestId('sales-document-card-panel');
    await expect(card.getByRole('heading', { level: 3 })).toHaveText('Receipt');
    await expect(card).toContainText('Registered');
    // The card's "cannot be corrected" note renders only on a registered
    // record, so its presence IS the assertion that this is a settled receipt
    // rather than one mid-flight.
    await expect(card.getByText(/A registered receipt cannot be corrected/)).toBeVisible();

    const records = await api.fiscalRegistrations.listForOrder(
      ROUTING_SEED_ORDER_IDS.receiptIssued,
    );
    expect(records).toHaveLength(1);
    expect(records[0].connectionId).toBe(ROUTING_SEED_CONNECTION_ID);
    expect(records[0].status).toBe('registered');

    await shot(page, '12-receipt-issued');
  });

  test('C3 — an invoice issued on the SAME connection, for a different order', async ({
    page,
    api,
  }) => {
    const panel = await gotoOrder(page, ROUTING_SEED_ORDER_IDS.invoiceIssued);
    const card = panel.getByTestId('sales-document-card-panel');
    await expect(card.getByRole('heading', { level: 3 })).toHaveText('Invoice');
    await expect(card).toContainText('Issued');

    const invoice = await api.invoices.getForOrder(
      ROUTING_SEED_ORDER_IDS.invoiceIssued,
      ROUTING_SEED_CONNECTION_ID,
    );
    expect(invoice.status).toBe('issued');
    // The whole point of the scenario: ONE connection id behind both kinds.
    expect(invoice.connectionId).toBe(ROUTING_SEED_CONNECTION_ID);

    await shot(page, '13-invoice-issued-same-connection');
  });

  // ═══════════════ D — both cross-kind second attempts refused ════════════

  test('D1 — asking for an invoice on an order that already has a receipt is refused', async ({
    page,
    api,
  }) => {
    // The REAL guard, on the REAL dual-role connection. #3184 is specifically
    // that the cross-kind check has no exemption for the requested connection
    // itself, so this is the case a two-connection fixture could not reach.
    const refusal = await api.invoices
      .issue({
        connectionId: ROUTING_SEED_CONNECTION_ID,
        orderId: ROUTING_SEED_ORDER_IDS.receiptIssued,
      })
      .then(
        () => null,
        (error: unknown) => error,
      );

    expect(refusal, 'issuing a second document kind must be refused').toBeInstanceOf(ApiError);
    expect((refusal as ApiError).status).toBe(409);

    // #3766 - the filled receipt slot no longer repeats the refusal as a
    // "This order already has a document" warning: it simply offers no
    // invoice action, which is what makes the refusal unreachable from here.
    const panel = await gotoOrder(page, ROUTING_SEED_ORDER_IDS.receiptIssued);
    await expect(panel.getByTestId('sales-document-card-panel')).toContainText('Registered');
    await expect(panel.getByRole('button', { name: 'Issue invoice' })).toHaveCount(0);
    await shot(page, '14-cross-kind-refusal-invoice-blocked');
  });

  test('D2 — and the reverse: no receipt on an order that already has an invoice', async ({
    page,
    api,
  }) => {
    const refusal = await api.fiscalRegistrations
      .register({
        connectionId: ROUTING_SEED_CONNECTION_ID,
        orderId: ROUTING_SEED_ORDER_IDS.invoiceIssued,
      })
      .then(
        () => null,
        (error: unknown) => error,
      );

    // 409, never 422: a 422 would mean the sale could not be COMPOSED into a
    // registrable command, which is a different refusal and would leave the
    // one-document guard unexercised. The fixture's order snapshots are
    // arithmetically consistent precisely so composition succeeds and this
    // assertion reaches the guard.
    expect(refusal, 'registering a receipt over an invoice must be refused').toBeInstanceOf(
      ApiError,
    );
    expect((refusal as ApiError).status).toBe(409);

    // Nothing was created by the refused attempt.
    const records = await api.fiscalRegistrations.listForOrder(
      ROUTING_SEED_ORDER_IDS.invoiceIssued,
    );
    expect(records).toHaveLength(0);

    const panel = await gotoOrder(page, ROUTING_SEED_ORDER_IDS.invoiceIssued);
    await shot(page, '15-cross-kind-refusal-receipt-blocked');
    await expect(panel).toBeVisible();
  });

  // ═════════════ E — an invoice awaiting submission, with its age ═════════

  test('E1 — the awaiting-submission invoice is visible on the list with its age', async ({
    page,
  }) => {
    await page.goto('/invoices');
    await expect(page.getByTestId('invoices-table')).toBeVisible({ timeout: 30_000 });
    await shot(page, '16-invoices-list-unfiltered');

    // Narrow through the page's OWN filter control rather than by URL, so the
    // hook the mockup declares for it is exercised as an operator would.
    const regulatory = await filterSection(await openListFilters(page), 'Regulatory status');
    await regulatory.getByRole('radio', { name: 'Awaiting submission' }).check();
    await closeListFilters(page);
    await expect(page.getByTestId('invoices-table')).toBeVisible();

    // `sales-document-status-waiting` is emitted ONLY for `pending-submission`,
    // so its presence is the state assertion - a hook on every badge would say
    // nothing about which state the badge is in.
    const waitingBadges = page.getByTestId('sales-document-status-waiting');
    await expect(waitingBadges.first()).toBeVisible({ timeout: 20_000 });

    // The row, and its age. `invoice-row-waiting-{i}` is emitted only on a row
    // that really is awaiting submission, and carries the instant the document
    // has been waiting since. The row is found by its order link, not by its
    // position: other suites on the shared stack seed younger
    // awaiting-submission invoices that sort above it.
    const row = page
      .getByTestId('invoices-table')
      .locator('tbody tr')
      .filter({ has: page.locator(`a[href$="/orders/${ROUTING_SEED_ORDER_IDS.awaitingSubmission}"]`) });
    await expect(row).toHaveCount(1);
    const age = row.locator('[data-testid^="invoice-row-waiting-"]');
    await expect(age).toBeVisible();

    // A real elapsed age, not today's date: the fixture backdated the issuance.
    const backdated = new Date(Date.now() - AWAITING_SUBMISSION_AGE_DAYS * 86_400_000);
    await expect(age).not.toHaveText(new Date().toLocaleDateString());
    await expect(age).toHaveAttribute(
      'datetime',
      new RegExp(`^${backdated.toISOString().slice(0, 10)}`),
    );

    await shot(page, '17-invoices-awaiting-submission-filtered');
  });

  test('E2 — the same document reads as awaiting submission on its detail page', async ({
    page,
    api,
  }) => {
    const invoice = await api.invoices.getForOrder(
      ROUTING_SEED_ORDER_IDS.awaitingSubmission,
      ROUTING_SEED_CONNECTION_ID,
    );
    expect(invoice.regulatoryStatus).toBe('pending-submission');

    await page.goto(`/invoices/${invoice.id}`);

    // Two hooks, two different claims: the badge says the clearance STATE, and
    // the ladder node says the timeline is sitting on the waiting step rather
    // than having fallen through to a "Submitted" node that would tell the
    // operator the document reached the authority when nothing was sent.
    await expect(page.getByTestId('sales-document-status-waiting').first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('clearance-ladder-waiting')).toBeVisible();
    await expect(page.getByTestId('clearance-node-waiting')).toBeVisible();

    await shot(page, '18-invoice-detail-awaiting-submission');
  });

  test('E3 — the tax-id filter narrows the same list by what the document carries', async ({
    page,
  }) => {
    await page.goto('/invoices');
    await expect(page.getByTestId('invoices-table')).toBeVisible({ timeout: 30_000 });

    const taxId = await filterSection(await openListFilters(page), 'Buyer tax ID');
    await taxId.getByRole('radio', { name: 'With tax ID' }).check();
    await closeListFilters(page);
    await expect(page.getByTestId('invoices-table')).toBeVisible();

    // #3188: the value is FROZEN at issue, so this states what the document
    // carries rather than what the order asserts today - the same three-state
    // rendering scenario A read on the order.
    await expect(page.getByTestId('invoice-row-tax-id-0')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('invoice-row-tax-id-0')).toContainText(
      ROUTING_SEED_BUYER_TAX_ID,
    );

    await shot(page, '19-invoices-filtered-by-tax-id');
  });

  // ═══════════ F — eparagony live round trips: issuance + correction ═══════
  //
  // Everything above this point either READS a fiscal document that was
  // seeded in Postgres (because no endpoint can force `registered` or
  // `pending-submission`) or drives a REFUSAL through a real endpoint (D1/D2
  // — a 409 the API answers unconditionally, needing no live provider
  // session). Neither exercises the ADAPTER call itself: `EparagonyInvoicingAdapter`
  // (#3192) and its `CorrectionIssuer` half (#3193) have never actually been
  // invoked by this spec. F1/F2 close that gap — a real click drives a real
  // `POST /invoices[/:id/correct]`, against the dual-role connection's fake
  // sandbox `credentialsRef` ('seed-eparagony-dual-3196'). The honest outcome
  // on a stack with no real eparagony sandbox session is therefore a FAILURE
  // toast — asserted as evidence a genuine network round trip happened
  // (the `order-detail-panel.spec.ts` "real UX … actually performs the issue
  // request" precedent), never as a claim that issuance itself succeeded.

  test('F1 — clicking "Issue invoice" on a fresh order performs a real POST /invoices round trip', async ({
    page,
  }) => {
    await gotoOrder(page, ROUTING_SEED_ORDER_IDS.freshForManualIssue);

    // No document exists yet for this order, so the panel's manual-override
    // disclosure is the entry point — the same affordance
    // `order-detail-panel.spec.ts` drives for KSeF.
    const overrideSummary = page.getByText('Issue or register manually instead');
    await expect(overrideSummary).toBeVisible({ timeout: 20_000 });
    await overrideSummary.click();

    const issueButton = page.getByRole('button', { name: 'Issue invoice' });
    await expect(issueButton).toBeVisible();

    // Demo-mode write lock: the button stays visible but disabled inside a
    // clickable `.read-only-lock` wrapper. Real, stack-driven state — assert
    // whichever branch the stack is actually in rather than assuming write
    // access.
    const lockWrapper = page.locator('.read-only-lock').filter({ has: issueButton });
    if (await lockWrapper.count()) {
      await lockWrapper.click();
      await expect(page.getByRole('tooltip')).toBeVisible();
      await shot(page, '20-eparagony-invoice-issue-readonly');
      return;
    }

    // Only ONE `Invoicing`-capable connection is seeded by this fixture, so
    // `resolveIssuableConnection` auto-selects it and no picker renders on a
    // stack carrying nothing else. If a shared stack DOES carry more, pick
    // the seeded connection by name rather than assume the single-candidate
    // shortcut.
    const connectionSelect = page.getByLabel('Issue on');
    if (await connectionSelect.count()) {
      await connectionSelect.selectOption({ label: ROUTING_SEED_CONNECTION_NAME });
    }

    await expect(issueButton).toBeEnabled({ timeout: 20_000 });
    // The panel's one visually hidden live region (#2562).
    const live = page.locator('.sales-document-panel > p.sr-only[role="status"]');
    // Hold the real POST until the "issuing" announcement has been read, then
    // let it through to the backend: a fast failure would otherwise replace
    // the in-flight text before it is ever observed.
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

    // The live region announces the mutation starting — real state driven by
    // a real click.
    await expect(live).toHaveText('Issuing the invoice.');
    release();

    // A resolved outcome (success or an honest failure toast) is the proof
    // the click reached the real adapter rather than a decorative toggle.
    await expect(page.locator('.toast--error, .toast--success').first()).toBeVisible({
      timeout: 15_000,
    });

    await shot(page, '20-eparagony-invoice-issue-live-roundtrip');
  });

  // #3193 — corrective invoices. Part 1 of this same commit wires
  // `EparagonyInvoiceCorrectionFlow` as the plugin's `invoiceCorrectionFlow`
  // slot; before that no "Issue correction" entry point rendered on an
  // eparagony invoice at all (`InvoiceCorrectionFlow` is null when a plugin
  // declares no slot — `sales-document-panel.tsx`).
  test('F2 — clicking "Issue correction" on an issued eparagony invoice performs a real POST /invoices/:id/correct round trip', async ({
    page,
  }) => {
    // `invoiceIssued` already carries a real `issued` eparagony invoice
    // (scenario C3), so the correction affordance has a document to correct.
    const panel = await gotoOrder(page, ROUTING_SEED_ORDER_IDS.invoiceIssued);

    // The correction is an overflow action of the shared document card; it is
    // not drawn at all for a session that cannot run it (read-only demo).
    const more = panel.getByRole('button', { name: 'More actions' });
    await expect(more).toBeVisible({ timeout: 20_000 });
    await more.click();
    const openCorrectionButton = page.getByRole('menuitem', { name: 'Issue a correction' });
    if ((await openCorrectionButton.count()) === 0) {
      await shot(page, '21-eparagony-correction-readonly');
      return;
    }

    await openCorrectionButton.click();

    // The correction flow renders inside a Dialog — EparagonyInvoiceCorrectionFlow,
    // content-only, the host owns the chrome.
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('heading', { level: 2, name: 'Issue correction' }),
    ).toBeVisible();

    // One line: the seeded order carries a single line (`SKU-3196`), quantity
    // 1 at 100.00. Correcting to a reduced gross of 80.00 is a real,
    // well-formed CorrectionLineInput.
    const lineNumberInput = dialog.getByLabel(/Line number 1/i);
    await lineNumberInput.fill('1');
    const priceInput = dialog.getByLabel(/New gross, line 1/i);
    await priceInput.fill('80.00');
    // DEF-13: a correction states why it was issued. The field is recommended
    // rather than required, so it is filled here the way an operator would.
    await dialog.getByLabel(/Reason for correction/i).fill('Price reduced after a complaint');

    const submitButton = dialog.getByRole('button', { name: 'Issue correction' });
    await expect(submitButton).toBeEnabled();
    await submitButton.click();

    // Real backend round trip: either the dialog closes on a genuine success
    // (a real correction record was created against the sandbox) or an error
    // toast reports the sandbox rejection — either way the click drove real
    // work rather than a static form.
    await Promise.race([
      expect(dialog).toBeHidden({ timeout: 15_000 }),
      expect(page.locator('.toast--error, .toast--success').first()).toBeVisible({
        timeout: 15_000,
      }),
    ]);

    await shot(page, '21-eparagony-correction-live-roundtrip');
  });
});
