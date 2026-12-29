/**
 * Catalog cleanup: product peek and product page (#4566)
 *
 * Covers #4560 (the peek: photo beside four facts, the VAT rate as a rate, no
 * make-bundle action) and #4561 (the product page: VAT and margin under the
 * price, "Make a bundle from this" only in the bundles tile, rail order Photos,
 * Description, Source, offers accordion closed with a search box).
 *
 * MUTATING, restored in `afterAll`: the same seed as the products list
 * (`support/catalog-cleanup-seed.ts`) so the product has one offer to show.
 * Nothing is written through the UI. Skips with a reason when the stack has
 * fewer than two plain products.
 *
 * @module tests/catalog-cleanup
 */
import { test, expect } from '../../src/fixtures/test';
import {
  clearCatalogCleanup,
  pickCatalogProducts,
  seedCatalogCleanup,
  type CatalogCleanupProducts,
} from '../../src/support/catalog-cleanup-seed';

let products: CatalogCleanupProducts | null = null;

test.describe('catalog cleanup: product peek and page', () => {
  test.beforeAll(async ({ api }) => {
    products = await pickCatalogProducts(api);
    await seedCatalogCleanup(products?.listedVariantId ?? null);
  });

  test.afterAll(async () => {
    await clearCatalogCleanup();
  });

  test.beforeEach(() => {
    test.skip(products === null, 'The stack needs two plain products with a SKU.');
  });

  test('the peek shows four facts, VAT as a rate, the offer, and no make-bundle action', async ({ page, pages }) => {
    const peek = await pages.productsList.openPeek(products!.listed.id);
    const facts = peek.locator('.product-peek-facts');
    await expect(facts.locator('dt')).toHaveText(['Available', 'In the main shop', 'Tax rate', 'Margin']);
    // A rate, or the plain statement that the shop sent none - never a "Set" badge.
    const tax = facts.locator('dt', { hasText: 'Tax rate' }).locator('xpath=following-sibling::dd[1]');
    await expect(tax).toHaveText(/\d+(?:[.,]\d+)?\s?%|did not report a rate/);
    await expect(tax).not.toContainText(/^Set$/);

    const offers = peek.locator('.product-peek-section').filter({
      has: page.locator('.product-peek-section__head', { hasText: 'Offers' }),
    });
    await expect(offers.locator('.product-peek-section__count')).toHaveText('1');
    await expect(page.getByRole('link', { name: 'Make a bundle from this' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Make a bundle from this' })).toHaveCount(0);
  });

  test('the product page puts VAT and margin under the price and the bundle action in its tile', async ({
    page,
    api,
  }) => {
    // The purchase-price nudge is offered for a single-variant product with no cost yet.
    const single = (await api.products.list({ limit: 50 })).items.find(
      (p) => p.variantCount === 1 && !p.bundle && p.id !== products!.listed.id,
    );
    test.skip(!single, 'The stack needs a single-variant plain product.');
    await page.goto(`/products/${single!.id}`);
    const overview = page.getByTestId('product-overview');
    await expect(overview).toBeVisible();

    const priceTile = overview.locator('.pm-kpi').filter({ hasText: 'Price (gross)' });
    await expect(priceTile).toContainText(/VAT \d+(?:[.,]\d+)?%|No VAT rate/);
    // Either the margin or the nudge to set a purchase price.
    await expect(
      priceTile.getByTestId('product-margin').or(priceTile.getByTestId('product-set-cost')).first(),
    ).toBeVisible();

    const bundleTile = overview.locator('.pm-kpi').filter({ hasText: 'In bundles' });
    await expect(bundleTile.getByTestId('product-detail-make-bundle')).toBeVisible();
    await expect(page.getByTestId('product-detail-make-bundle')).toHaveCount(1);
  });

  test('the rail reads Photos, Description, Source; offers start closed and search when opened', async ({ page }) => {
    await page.goto(`/products/${products!.listed.id}`);
    const rail = page.locator('.pm-rail');
    await expect(rail).toBeVisible();
    const titles = (await rail.locator(':scope > section h2, :scope > section h3, :scope > * .composer-section__title').allTextContents())
      .map((t) => t.trim())
      .filter((t) => ['Photos', 'Description', 'Source'].includes(t));
    const expected = products!.listed.description ? ['Photos', 'Description', 'Source'] : ['Photos', 'Source'];
    expect(titles).toEqual(expected);
    await expect(page.getByTestId('product-source-table')).toBeVisible();

    const offers = page.getByTestId('product-offers');
    const toggle = offers.getByRole('button', { name: /Offers by connection/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(offers.getByRole('searchbox')).toBeVisible();
  });
});
