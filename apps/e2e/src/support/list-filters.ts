/**
 * List Filters panel helpers (#4565)
 *
 * Every list keeps its filters in the Filters side panel rather than as
 * dropdowns in the toolbar. These open the panel, expand a section and hand
 * back its radio group, so a spec drives a filter the way an operator does.
 *
 * @module support/list-filters
 */
import type { Locator, Page } from '@playwright/test';

/** Opens the Filters panel and returns it. */
export async function openListFilters(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Filters/ }).click();
  const panel = page.getByRole('dialog');
  await panel.waitFor();
  return panel;
}

/** Expands a panel section (if collapsed) and returns its radio group. */
export async function filterSection(panel: Locator, title: string): Promise<Locator> {
  const details = panel.locator('details.filter-section').filter({
    has: panel.page().locator('.filter-section__title').getByText(title, { exact: true }),
  });
  if ((await details.getAttribute('open')) === null) {
    await details.locator('summary').click();
  }
  return details.getByRole('radiogroup', { name: title });
}

/** Closes the Filters panel. */
export async function closeListFilters(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
}
