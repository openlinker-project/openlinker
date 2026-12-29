/**
 * Catalog cleanup: products list, free column layout, bundles list (#4566)
 *
 * Covers #4557 (shared toolbar, Views menu, personal field layout), #4558
 * (Filters-only toolbar, offers pills, the "+ Publish" rule) and #4559 (the
 * bundles list page and its menu entry).
 *
 * MUTATING, restored in `afterAll`: seeds one sandbox marketplace connection
 * and one offer mapping (`support/catalog-cleanup-seed.ts`), and makes one
 * product a bundle through the API for the bundles case, retiring it again.
 * The column layout lives in the browser's localStorage, so it never outlives
 * the test's context. Skips with a reason when the stack has fewer than three
 * plain products to work with.
 *
 * @module tests/catalog-cleanup
 */
import type { Page } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { ListToolbar } from '../../src/pages/list-toolbar.page';
import {
  clearCatalogCleanup,
  pickCatalogProducts,
  seedCatalogCleanup,
  type CatalogCleanupProducts,
} from '../../src/support/catalog-cleanup-seed';
import { closeListFilters, filterSection, openListFilters } from '../../src/support/list-filters';

let products: CatalogCleanupProducts | null = null;

async function searchProducts(page: Page, text: string): Promise<void> {
  await page.goto(`/products?search=${encodeURIComponent(text)}`);
  await expect(page.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();
}

test.describe('catalog cleanup: products list', () => {
  test.beforeAll(async ({ api }) => {
    products = await pickCatalogProducts(api);
    await seedCatalogCleanup(products?.listedVariantId ?? null);
  });

  test.afterAll(async () => {
    await clearCatalogCleanup();
  });

  test('the toolbar is search, Filters, Columns & sort, Views - no tabs, no count, no extra header buttons', async ({
    page,
    pages,
  }) => {
    await pages.productsList.goto();
    const toolbar = new ListToolbar(page);
    await expect(toolbar.root).toBeVisible();
    expect(await toolbar.controlOrder()).toEqual(['search', 'filters', 'columns', 'views']);
    // No result count in the toolbar: the pagination under the table says it.
    await expect(toolbar.root).not.toContainText(/\d/);
    await expect(page.getByRole('tablist')).toHaveCount(0);
    for (const gone of ['Cost prices', 'New bundle']) {
      await expect(page.getByRole('main').getByRole('button', { name: gone })).toHaveCount(0);
      await expect(page.getByRole('main').getByRole('link', { name: gone })).toHaveCount(0);
    }
    await expect(page.getByText('Needs a look', { exact: true })).toHaveCount(0);
  });

  test('every filter lives in the Filters panel and counts on the button', async ({ page, pages }) => {
    await pages.productsList.goto();
    const panel = await openListFilters(page);
    await expect(panel.getByRole('heading', { name: 'All filters' })).toBeVisible();
    for (const title of ['Stock', 'Source', 'Listings', 'Deleted at source']) {
      await expect(panel.locator('.filter-section__title').getByText(title, { exact: true })).toBeVisible();
    }

    const stock = await filterSection(panel, 'Stock');
    await stock.getByText('Out of stock', { exact: true }).click();
    await expect(page).toHaveURL(/[?&]stock=out\b/);
    await closeListFilters(page);
    await expect(new ListToolbar(page).filtersButton).toContainText('1');

    await openListFilters(page);
    await page.getByRole('dialog').getByRole('button', { name: 'Clear all' }).click();
    await expect(page).not.toHaveURL(/[?&]stock=/);
  });

  test('the field layout stacks, splits and restores, and survives a reload', async ({ page, pages }) => {
    await pages.productsList.goto();
    const toolbar = new ListToolbar(page);
    let panel = await toolbar.openColumns();
    await expect(panel.layoutTag).toHaveText('Suggested');
    const suggested = await panel.columns.count();
    expect(suggested, 'the products list suggests more than one free column').toBeGreaterThan(1);
    // "Last sync" is hidden by default (#4558).
    await expect(panel.root.getByRole('button', { name: 'Show field Last sync' })).toBeVisible();

    await panel.firstUnderButton.click();
    await expect(panel.columns).toHaveCount(suggested - 1);
    await expect(panel.layoutTag).toHaveText('Your layout');
    await panel.close();
    await expect(page.getByRole('columnheader')).not.toHaveCount(0);

    await page.reload();
    panel = await toolbar.openColumns();
    await expect(panel.columns, 'the layout is kept per person across a reload').toHaveCount(suggested - 1);
    await expect(panel.layoutTag).toHaveText('Your layout');

    await panel.firstBesideButton.click();
    await expect(panel.columns).toHaveCount(suggested);

    await panel.firstUnderButton.click();
    await panel.restoreButton.click();
    await expect(panel.layoutTag).toHaveText('Suggested');
    await expect(panel.columns).toHaveCount(suggested);
    await expect(panel.restoreButton).toBeDisabled();
  });

  test('dragging a field onto another column stacks it', async ({ page, pages }) => {
    await pages.productsList.goto();
    const panel = await new ListToolbar(page).openColumns();
    const suggested = await panel.columns.count();
    // Onto the neighbouring column: the panel scrolls at 720px, and a drag whose
    // target is scrolled out of view never lands.
    const lastField = panel.columns.last().locator('.sv-fl-field').first();
    await lastField.dragTo(panel.columns.nth(suggested - 2));
    await expect(panel.columns).toHaveCount(suggested - 1);
    await expect(panel.layoutTag).toHaveText('Your layout');
    await panel.restoreButton.click();
    await expect(panel.columns).toHaveCount(suggested);
  });

  test('"+ Publish" shows only for a product with no offer anywhere; pills only for channels with one', async ({
    page,
    pages,
  }) => {
    test.skip(products === null, 'The stack needs two plain products with a SKU.');
    const { listed, unlisted } = products!;

    await searchProducts(page, listed.sku!);
    await expect(pages.productsList.row(listed.sku!)).toBeVisible();
    await expect(pages.productsList.coveragePills(listed.sku!)).toHaveCount(1);
    await expect(pages.productsList.publishCta(listed.sku!)).toHaveCount(0);

    await searchProducts(page, unlisted.sku!);
    await expect(pages.productsList.row(unlisted.sku!)).toBeVisible();
    await expect(pages.productsList.coveragePills(unlisted.sku!)).toHaveCount(0);
    await expect(pages.productsList.publishCta(unlisted.sku!)).toBeVisible();
  });

  test('bundles have their own list page and menu entry, and leave the products list', async ({ page, pages, api }) => {
    const all = await api.products.list({ limit: 50 });
    const plain = all.items.filter(
      (p) => p.sku !== null && (p.variantCount ?? 0) === 1 && !p.bundle && p.id !== products?.listed.id,
    );
    const [bundle, partA, partB] = plain;
    if (!bundle?.sku || !partA?.sku || !partB) {
      test.skip(true, 'The stack needs three single-variant plain products.');
      return;
    }
    const variantOf = async (productId: string): Promise<string> => {
      const variant = (await api.products.listVariants(productId)).items[0];
      if (!variant) throw new Error(`product ${productId} reported a variant but listed none`);
      return variant.id;
    };
    const [bv, av, cv] = await Promise.all([bundle.id, partA.id, partB.id].map(variantOf));
    await api.bundleDefinitions.create(bv, [
      { variantId: av, quantity: 1 },
      { variantId: cv, quantity: 2 },
    ]);
    try {
      await pages.productsList.goto();
      await page.getByRole('navigation').getByRole('link', { name: 'Bundles', exact: true }).click();
      await expect(page).toHaveURL(/\/products\/bundles(\?|$)/);
      await expect(page.getByRole('heading', { name: 'Bundles', exact: true })).toBeVisible();
      await expect(page.getByTestId('bundle-list-new-bundle')).toBeVisible();
      await expect(page.getByTestId(`bundle-list-row-${bundle.sku}`)).toBeVisible();

      // The bundle is not a row on the products list, and its parts carry no "used in" tag.
      await searchProducts(page, bundle.sku);
      await expect(pages.productsList.row(bundle.sku)).toHaveCount(0);
      await searchProducts(page, partA.sku);
      await expect(pages.productsList.row(partA.sku)).toBeVisible();
      await expect(page.locator('[data-testid^="product-used-in-bundles-"]')).toHaveCount(0);
    } finally {
      await api.bundleDefinitions.remove(bv);
    }
  });

  test('a sandbox connection reads as itself on the offers pill, with no SANDBOX tag', async ({ page, pages }) => {
    test.skip(products === null, 'The stack needs two plain products with a SKU.');
    await searchProducts(page, products!.listed.sku!);
    const pill = pages.productsList.coveragePills(products!.listed.sku!).first();
    await expect(pill).toBeVisible();
    await expect(pill).not.toContainText(/sandbox/i);
    await expect(page.getByRole('main')).not.toContainText(/\bSANDBOX\b/);
  });
});
