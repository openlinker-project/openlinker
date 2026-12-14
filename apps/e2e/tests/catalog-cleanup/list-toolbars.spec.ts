/**
 * Catalog cleanup: every list shares one toolbar (#4566)
 *
 * Covers #4565: the remaining lists render the shared `ListToolbar` in one
 * order - search, Filters, Columns & sort, Views - with no result count and no
 * saved-view tabs. A list may leave a slot out (not every list has a search or saved
 * views), but the slots it renders keep that order.
 *
 * READ-ONLY.
 *
 * @module tests/catalog-cleanup
 */
import { test, expect } from '../../src/fixtures/test';
import { ListToolbar } from '../../src/pages/list-toolbar.page';

const CANONICAL = ['search', 'filters', 'columns', 'views'];

const LISTS = [
  '/products',
  '/products/bundles',
  '/orders',
  '/customers',
  '/listings',
  '/shipments',
  '/returns',
  '/invoices',
  '/sales-documents',
  '/jobs-logs',
  '/webhook-deliveries',
  '/promotions',
];

test.describe('catalog cleanup: list toolbars', () => {
  for (const path of LISTS) {
    test(`${path} keeps search, Filters, Columns & sort, Views in order`, async ({ page }) => {
      await page.goto(path);
      const toolbar = new ListToolbar(page);
      await expect(toolbar.root).toBeVisible({ timeout: 30_000 });
      const order = await toolbar.controlOrder();
      expect(order, 'the toolbar renders at least Filters').toContain('filters');
      expect(order).toEqual(CANONICAL.filter((slot) => order.includes(slot)));
      await expect(toolbar.root).not.toContainText(/\d/);
      // The old view-tab strip (a "Views" group of tab buttons) is gone, and so
      // are the promotions status tabs: their built-in views live in the Views menu.
      await expect(page.getByRole('group', { name: 'Views', exact: true })).toHaveCount(0);
      await expect(page.locator('.sv-tab')).toHaveCount(0);
      if (path === '/promotions') await expect(page.getByRole('tablist')).toHaveCount(0);
    });
  }
});
