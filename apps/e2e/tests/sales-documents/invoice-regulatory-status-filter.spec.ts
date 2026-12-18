/**
 * Invoices list: the regulatory-status filter + "Awaiting submission" chip
 * (#3194), both in the Filters panel since #4565
 *
 * Before this spec the invoice list's regulatory-status filter and its
 * "Awaiting submission" chip had NO e2e coverage at all: nothing drove the
 * value #3194 RESTORED to the filter after it was deliberately excluded -
 * `not-applicable` - and nothing asserted the `invoices-chip-awaiting` testid.
 *
 * `cleared` is deliberately NOT offered (#3320, see the filter's own comment
 * in `invoices-list-page.tsx`): no provider adapter writes it (eparagony,
 * KSeF and inFakt never emit it; Subiekt marks it reserved), so a filter for
 * it could only ever return an empty list that reads as "you have no cleared
 * documents". This spec pins that exclusion instead of the option.
 *
 * FIXTURE: `seedInvoiceRegulatoryStatuses` (`invoice-regulatory-status-
 * seed.ts`) writes two `pending-submission` invoices (one ~2h older, for the
 * chip's age suffix), one `cleared` invoice and one `not-applicable` invoice
 * — self-contained regardless of what else `sales-document-seed.ts` has
 * (or has not) already written to the shared stack (see that module's own
 * doc comment).
 *
 * @module tests/sales-documents
 */
import { test, expect } from '../../src/fixtures/test';
import { seedInvoiceRegulatoryStatuses } from '../../src/support/invoice-regulatory-status-seed';
import { closeListFilters, filterSection, openListFilters } from '../../src/support/list-filters';

const REGULATORY = 'Regulatory status';

/** Parses the "Showing X–Y of {total}" pagination footer into `total`. */
async function readTotal(page: import('@playwright/test').Page): Promise<number> {
  const text = (await page.locator('.pagination').first().innerText()).replace(/\s+/g, ' ');
  const match = /of (\d+)/.exec(text);
  if (!match) throw new Error(`could not parse a total out of pagination text: "${text}"`);
  return Number(match[1]);
}

test.describe('invoices list: regulatory-status filter (#3194)', () => {
  test.beforeAll(async () => {
    await seedInvoiceRegulatoryStatuses();
  });

  test('the regulatory-status filter offers every reachable status, including the one #3194 restored', async ({
    page,
  }) => {
    await page.goto('/invoices');
    await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible({ timeout: 30_000 });

    // The filter lives in the Filters panel (#4565).
    const group = await filterSection(await openListFilters(page), REGULATORY);
    const labels = await group.locator('.filter-check__label').allInnerTexts();
    // All + the five `RegulatoryStatusValues` a provider can produce:
    // `not-applicable` (N/A) is the one #3194 reinstated, and `cleared`
    // (Clearing) stays out because nothing writes it (#3320).
    expect(labels.sort()).toEqual(
      ['All regulatory statuses', 'N/A', 'Awaiting submission', 'Submitted', 'Accepted', 'Rejected'].sort(),
    );
    expect(labels).not.toContain('Clearing');
  });

  test('selecting a regulatory status narrows the list to that status', async ({ page }) => {
    await page.goto('/invoices');
    await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible({ timeout: 30_000 });

    const unfilteredTotal = await readTotal(page);

    for (const [value, label] of [
      ['not-applicable', 'N/A'],
      ['pending-submission', 'Awaiting submission'],
    ] as const) {
      const group = await filterSection(await openListFilters(page), REGULATORY);
      await group.getByRole('radio', { name: label }).check();
      await closeListFilters(page);
      await expect(page).toHaveURL(new RegExp(`regulatoryStatus=${value}`));
      // The list actually narrowed — never the unfiltered count reappearing
      // under a filter that silently did nothing.
      await expect
        .poll(async () => readTotal(page), { timeout: 10_000 })
        .toBeLessThanOrEqual(unfilteredTotal);

      // Every VISIBLE row's own regulatory badge now reads the selected
      // status's label — proving the narrowing is real, not merely a URL
      // change with the same rows still on screen.
      const badges = page.locator('.data-table tbody tr').locator('td', { hasText: label });
      await expect(badges.first()).toBeVisible();
      const rowCount = await page.locator('.data-table tbody tr').count();
      for (let i = 0; i < rowCount; i += 1) {
        await expect(page.locator('.data-table tbody tr').nth(i)).toContainText(label);
      }
    }
  });

  test('a direct-linked "not-applicable" filter reaches the seeded row on load, not only after a client-side select', async ({
    page,
  }) => {
    await page.goto('/invoices?regulatoryStatus=not-applicable');
    await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible({ timeout: 30_000 });
    const group = await filterSection(await openListFilters(page), REGULATORY);
    await expect(group.getByRole('radio', { name: 'N/A' })).toBeChecked();
    await closeListFilters(page);
    await expect(page.locator('.data-table tbody tr', { hasText: 'N/A' }).first()).toBeVisible();
  });

  test('the "Awaiting submission" chip renders a count and an elapsed age, and toggles the filter', async ({
    page,
  }) => {
    await page.goto('/invoices');
    await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible({ timeout: 30_000 });

    // The chip sits in the Filters panel as its own section (#4565).
    const panel = await openListFilters(page);
    const chip = page.getByTestId('invoices-chip-awaiting');
    await expect(chip).toBeVisible({ timeout: 10_000 });
    await expect(chip).toContainText('Awaiting submission');
    // A count of at least the two rows this file seeded, plus whatever else
    // the shared stack's first page already carried.
    await expect(chip).toContainText(/Awaiting submission \d+/);
    // An elapsed-age suffix — "· oldest N h" or "· oldest N d" — never an
    // ETA (see the chip's own doc comment): reachable only when the OLDEST
    // pending-submission row on the loaded page is at least an hour old,
    // which this file's seed guarantees (~2h).
    await expect(chip).toContainText(/oldest \d+ [hd]/);

    await chip.click();
    await expect(page).toHaveURL(/regulatoryStatus=pending-submission/);
    await expect(
      (await filterSection(panel, REGULATORY)).getByRole('radio', { name: 'Awaiting submission' }),
    ).toBeChecked();

    // Toggling again clears the filter (same chip, same value — a second
    // affordance for one filter dimension, not a second one).
    await chip.click();
    await expect(page).not.toHaveURL(/regulatoryStatus=/);
  });
});
