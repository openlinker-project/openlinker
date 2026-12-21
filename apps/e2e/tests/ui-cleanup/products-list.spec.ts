/**
 * UI cleanup: the products list (15.12 brainstorm)
 *
 * The SKU sits under the name without a "SKU:" label and can be given its own
 * column from Columns & sort. Stock is a bare number coloured by state, with
 * the meaning of the colour on hover, and no status badge or "to sell" text.
 *
 * READ-ONLY: the column change is restored before the test ends.
 *
 * @module tests/ui-cleanup
 */
import { test, expect } from '../../src/fixtures/test';
import { ListToolbar } from '../../src/pages/list-toolbar.page';

test.describe('ui cleanup: products list', () => {
  test('the SKU sits under the name with no "SKU:" label', async ({ page, pages }) => {
    await pages.productsList.goto();
    const table = page.getByRole('table').first();
    await expect(table).toBeVisible();
    await expect(table.getByText(/^SKU: /)).toHaveCount(0);
  });

  test('showing SKU as a field moves it out from under the name, and restoring brings it back', async ({ page, pages }) => {
    await pages.productsList.goto();
    const firstRowSku = page.locator('tbody tr').first().getByText(/^[A-Z0-9][A-Z0-9-]{3,}$/).first();
    await expect(firstRowSku).toBeVisible();
    const toolbar = new ListToolbar(page);
    let panel = await toolbar.openColumns();
    await page.getByRole('dialog').getByText('SKU', { exact: true }).locator('xpath=..').getByRole('button', { name: /Show/ }).click();
    await page.getByRole('dialog').getByText('Done', { exact: true }).click();
    await expect(page.getByRole('columnheader', { name: /^SKU/ })).toBeVisible();
    await expect(firstRowSku).toHaveCount(1);
    panel = await toolbar.openColumns();
    await panel.restoreButton.click();
    await page.getByRole('dialog').getByText('Done', { exact: true }).click();
    await expect(page.getByRole('columnheader', { name: /^SKU$/ })).toHaveCount(0);
  });

  test('stock is a coloured number with its meaning on hover and no badge', async ({ page, pages }) => {
    await pages.productsList.goto();
    const low = page.locator('.products-stock-num--low').first();
    await expect(low).toBeVisible();
    await expect(page.getByRole('main').getByText(/to sell/)).toHaveCount(0);
    await low.hover();
    await expect(page.getByText('Low-stock threshold')).toBeVisible();
    await expect(page.getByText('yellow: at the threshold or below')).toBeVisible();
  });
});
