/**
 * Catalog cleanup: orders list (#4566)
 *
 * Covers #4562 and #4661: one status badge per row whose panel says what to do
 * and holds Retry, no positive "Synced" anywhere, the sales channel without a
 * "-> destination", one placed date, an overdue warning instead of a ship-by
 * column, the shared toolbar with Status / Source & dates / Shipment / Gifts in
 * the Filters panel, and the new built-in views. Also #4564: the sandbox
 * channel's chip carries no SANDBOX tag.
 *
 * MUTATING, restored in `afterAll`: seeds two orders (one failed and late, one
 * synced) on a sandbox marketplace connection (`support/catalog-cleanup-seed.ts`).
 * Retry is asserted present, never clicked.
 *
 * @module tests/catalog-cleanup
 */
import type { Page } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { ListToolbar } from '../../src/pages/list-toolbar.page';
import { CC_FAILED_REASON, CC_ORDERS, clearCatalogCleanup, seedCatalogCleanup } from '../../src/support/catalog-cleanup-seed';
import { closeListFilters, openListFilters } from '../../src/support/list-filters';

async function gotoSeededOrders(page: Page, query = ''): Promise<void> {
  await page.goto(`/orders?search=E2E-CC${query}`);
  await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: CC_ORDERS.failed.number })).toBeVisible();
}

test.describe('catalog cleanup: orders list', () => {
  test.beforeAll(async () => {
    await seedCatalogCleanup(null);
  });

  test.afterAll(async () => {
    await clearCatalogCleanup();
  });

  test('the toolbar is search, Filters, Columns & sort, Views - no tabs, no count', async ({ page }) => {
    // Unfiltered: a search counts on the Filters button like any other filter.
    await page.goto('/orders');
    await expect(page.getByRole('row').filter({ hasText: CC_ORDERS.failed.number })).toBeVisible();
    const toolbar = new ListToolbar(page);
    expect(await toolbar.controlOrder()).toEqual(['search', 'filters', 'columns', 'views']);
    await expect(toolbar.root).not.toContainText(/\d/);
    await expect(page.getByRole('tablist')).toHaveCount(0);
    await expect(page.getByText('Needs a look', { exact: true })).toHaveCount(0);
  });

  test('the status badge explains a failed copy and holds Retry; a sync is never shown as Synced', async ({ page, pages }) => {
    await gotoSeededOrders(page);
    const list = pages.ordersList;
    // Retry lives only in the panel, never under the order number.
    await expect(list.row(CC_ORDERS.failed.number).getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
    await expect(list.statusBadge(CC_ORDERS.failed.number)).toHaveText('Problem');

    const failedPanel = await list.openStatusPanel(CC_ORDERS.failed.number);
    await expect(failedPanel).toContainText('The order could not be passed to the shop');
    await expect(failedPanel).toContainText(CC_FAILED_REASON);
    await expect(failedPanel.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(list.statusBadge(CC_ORDERS.synced.number)).toHaveText('To send');
    await expect(page.getByRole('table')).not.toContainText(/\bSynced\b/);
    const syncedPanel = await list.openStatusPanel(CC_ORDERS.synced.number);
    await expect(syncedPanel).toContainText('There is no label yet');
    await expect(syncedPanel).not.toContainText(/\bSynced\b/);
    await expect(syncedPanel.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  });

  test('the row shows the sales channel only, a late warning, and no ship-by column', async ({ page, pages }) => {
    await gotoSeededOrders(page);
    const failedRow = pages.ordersList.row(CC_ORDERS.failed.number);
    await expect(failedRow).toContainText(/Late by \d+ h/);
    await expect(failedRow).not.toContainText('→');
    await expect(pages.ordersList.row(CC_ORDERS.synced.number)).not.toContainText(/Late by/);
    await expect(page.getByRole('columnheader', { name: /ship.?by/i })).toHaveCount(0);
    // The sandbox source reads as its channel, with no SANDBOX tag (#4564).
    const chip = failedRow.locator('.connection-chip').filter({ visible: true }).first();
    await expect(chip).toBeVisible();
    await expect(chip).not.toContainText(/sandbox/i);
  });

  test('the Filters panel holds Status, Source & dates, Shipment and Gifts', async ({ page }) => {
    await gotoSeededOrders(page);
    const panel = await openListFilters(page);
    for (const title of ['Status', 'Source & dates', 'Shipment', 'Gifts']) {
      await expect(panel.locator('.filter-section__title').getByText(title, { exact: true })).toBeVisible();
    }
    await closeListFilters(page);
  });

  test('the built-in views include late, product problem, packing station, buyer note and open return', async ({ page }) => {
    await gotoSeededOrders(page);
    const toolbar = new ListToolbar(page);
    const menu = await toolbar.openViews();
    for (const name of [
      'Late to ship',
      'Problem: product',
      'At the packing station',
      'With a buyer note',
      'With an open return',
    ]) {
      await expect(menu.locator('.sv-menu__name').getByText(name, { exact: true })).toBeVisible();
    }
    await expect(menu.locator('.sv-menu__name').getByText('Synced', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await toolbar.selectView('Late to ship');
    await expect(page).toHaveURL(/[?&]slaState=overdue\b/);
    await expect(page.getByRole('row').filter({ hasText: CC_ORDERS.failed.number })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: CC_ORDERS.synced.number })).toHaveCount(0);
  });
});
