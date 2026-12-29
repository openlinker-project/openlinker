/**
 * Catalog cleanup: the Help page (#4566)
 *
 * Covers #4563: `/help` lists every guide, reachable from the "Help" menu
 * entry; search narrows the cards; the guides for the page the operator came
 * from come first; a card opens the real guide drawer; the `?` shortcut opens
 * nothing on this page; the guide buttons left the page headers.
 *
 * READ-ONLY.
 *
 * @module tests/catalog-cleanup
 */
import { test, expect } from '../../src/fixtures/test';
import { HelpPage } from '../../src/pages/help.page';

const ALL_GUIDES = [
  'gifts-list',
  'gifts-detail',
  'gifts-bench',
  'gifts-returns',
  'bundles',
  'stock',
  'gifts-stock',
  'promotions',
  'sales-documents',
  'gift-documents',
  'gift-report',
];

test.describe('catalog cleanup: Help page', () => {
  test('the Help menu entry opens a page listing every guide', async ({ page, pages }) => {
    await pages.productsList.goto();
    await page.getByRole('navigation').getByRole('link', { name: 'Help', exact: true }).click();
    await expect(page).toHaveURL(/\/help(\?.*)?$/);
    const help = new HelpPage(page);
    for (const id of ALL_GUIDES) await expect(help.card(id)).toBeVisible();
    await expect(help.cards).toHaveCount(ALL_GUIDES.length);
  });

  test('search narrows the cards and says when nothing matches', async ({ page }) => {
    const help = new HelpPage(page);
    await help.goto();
    await help.search.fill('bundle');
    await expect(help.card('bundles')).toBeVisible();
    await expect(help.card('gift-report')).toHaveCount(0);
    await help.search.fill('zzzz-no-such-guide');
    await expect(help.cards).toHaveCount(0);
    await expect(page.getByText('Nothing matches "zzzz-no-such-guide"')).toBeVisible();
  });

  test('the guides for the page you came from come first, and a card opens its guide', async ({ page }) => {
    const help = new HelpPage(page);
    await help.goto('/products/bundles');
    await expect(help.hereGroup).toBeVisible();
    await expect(help.hereGroup.getByTestId('help-card-bundles')).toBeVisible();
    await help.openGuide('bundles');
    await expect(page.getByRole('dialog', { name: 'How bundles work' })).toBeVisible();
  });

  test('? opens no guide on the Help page', async ({ page }) => {
    const help = new HelpPage(page);
    await help.goto();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('?');
    await page.waitForTimeout(500);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('the old header guide buttons are gone', async ({ page }) => {
    for (const [path, title, testId] of [
      ['/promotions', 'Promotions', 'promotions-guide-button'],
      ['/inventory/movements', 'Stock movement history', 'stock-movements-help'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
      await expect(page.getByTestId(testId)).toHaveCount(0);
    }
  });
});
