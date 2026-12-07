/**
 * Erli: a row blocked on Review is fixed in the editor and then publishes (#4456 / #4493)
 *
 * Erli borrows Allegro's category ids and accepts a category only when the
 * offer carries the attributes that category requires. Before #4456 such an
 * offer published, answered 202, and could never be bought. This walks the
 * operator path against a LIVE Erli sandbox:
 *
 *   1. Review blocks every row whose category parameters (or image) are
 *      missing, with an error mark that names the causes;
 *   2. the editor, opened through the row's Fix, marks exactly the empty
 *      required fields, and the marks clear as they are filled;
 *   3. once every row is fixed, Review counts them all ready and the batch
 *      publishes every offer;
 *   4. once Erli has processed them, the status read back reports every
 *      offer buyable - no problem left.
 *
 * WHAT IT DOES NOT PROVE:
 *   - an error Erli reports only after submit (a title it rejects, a value the
 *     adapter could not send). The editor stops both before they reach Erli -
 *     the title field caps at 75 characters and numeric fields refuse text -
 *     and the title the offer is built with comes from the product master, so
 *     producing one needs a change in the master itself, which this suite does
 *     not make. The adapter's handling of both is covered by its unit tests.
 *   - the missing-image case unless one of the products has no image; a row
 *     with an image simply skips that step.
 *
 * Opt-in: `E2E_TEST_ERLI_LIVE=true`, an ACTIVE Erli connection (use a sandbox:
 * this publishes real offers) and `E2E_ERLI_LIVE_PRODUCTS` naming products not
 * yet listed there, each as `ol_product_x=<category>`, where `<category>` is the
 * leaf name, optionally preceded by ancestors (`Ładowarki samochodowe >
 * Ładowarki USB`). The category is picked in the editor the way an operator
 * does it. Until a category is known the wizard cannot read its required
 * parameters, so the rows only block once one is set.
 *
 * Choose categories Erli actually places products in. Erli borrows Allegro's
 * ids, but places a product in one of its own categories only for some of
 * them, and gives no reason for the rest; an unplaced offer keeps a `category`
 * problem for good, which this suite then reports as a failure. On the Erli
 * sandbox, the `Wyposażenie i akcesoria samochodowe` branch was seen placed.
 * Optional `E2E_ERLI_LIVE_IMAGE_URL` is the address added to a product that has
 * no image. Screenshots are attached per state; run with `--trace=on` to keep
 * them on a passing run.
 *
 * @module apps/e2e/tests/erli
 */
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, test } from '../../src/fixtures/test';
import { PlatformType } from '../../src/world/world';
import { BulkOfferWizard } from '../../src/pages/bulk-offer-wizard.page';

/** Erli's read-after-write lag is about twenty minutes (ADR-025 §1). */
const READ_BACK_TIMEOUT_MS = 35 * 60_000;
const READ_BACK_INTERVAL_MS = 60_000;

interface LiveProduct {
  id: string;
  categorySearch: string;
}

function parseProducts(raw: readonly string[]): LiveProduct[] {
  return raw.map((entry) => {
    const [id, categorySearch = ''] = entry.split('=');
    return { id: id.trim(), categorySearch: categorySearch.trim() };
  });
}

/**
 * Pick a category in the editor's picker. `search` is the leaf name, optionally
 * preceded by ancestor names (`Ładowarki samochodowe > Ładowarki do laptopów`):
 * the leaf is searched, and the hit whose path names every ancestor is taken,
 * since one leaf name can occur in several branches.
 */
async function pickCategory(page: Page, dialog: Locator, search: string): Promise<void> {
  const parts = search.split('>').map((part) => part.trim());
  const leaf = parts[parts.length - 1];
  await dialog.getByRole('button', { name: 'Change category' }).click();
  const picker = page.getByRole('dialog').filter({ has: page.getByLabel('Search all categories') });
  await picker.getByLabel('Search all categories').fill(leaf);
  let hit = picker.getByRole('listitem');
  for (const ancestor of parts.slice(0, -1)) hit = hit.filter({ hasText: ancestor });
  const select = hit.getByRole('button', { name: `Select ${leaf}`, exact: true }).first();
  await expect(select, `a selectable category matches "${search}"`).toBeVisible({ timeout: 30_000 });
  await select.click();
  await expect(picker).toBeHidden();
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  // Dialogs and popovers fade in; a capture taken mid-transition shows them blurred.
  await page.waitForTimeout(600);
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

/** The error mark of a Review row, named by its count and causes. */
function errorMark(row: Locator): Locator {
  return row.locator('.blocker-icons').getByRole('button', { name: /stops? this offer:/ });
}

/**
 * Give every field the editor marks invalid a value, the way an operator would:
 * the first real option of a list, a plain value for a text or number field.
 * Loops because a dependent parameter can appear once its parent is set.
 */
async function fillMarkedParameters(page: Page, dialog: Locator): Promise<void> {
  const section = dialog.locator('[data-focus-field="parameters"]');
  for (let round = 0; round < 25; round += 1) {
    const marked = section.locator('[aria-invalid="true"]');
    if ((await marked.count()) === 0) return;
    const control = marked.first();
    const tag = await control.evaluate((el) => el.tagName.toLowerCase());
    if (tag === 'select') {
      const value = await control.locator('option:not([value=""])').first().getAttribute('value');
      await control.selectOption(value ?? '');
    } else if (tag === 'input') {
      const type = await control.getAttribute('type');
      await control.fill(type === 'number' ? '10' : 'E2E-4456');
    } else {
      // A combobox: open it and take the first real option, probing the search
      // when the list starts empty.
      await control.click();
      const search = page.locator('.combobox__search');
      await expect(search).toBeVisible();
      const option = page
        .getByRole('listbox')
        .locator('[role="option"]:not(.combobox__option--disabled):not(.combobox__option--custom)')
        .first();
      let found = await option.isVisible().catch(() => false);
      for (const probe of 'aeiosn') {
        if (found) break;
        await search.fill(probe);
        found = await option.waitFor({ timeout: 1_500 }).then(() => true, () => false);
      }
      expect(found, 'a required list parameter offers at least one value').toBe(true);
      await option.click();
      if (await search.isVisible()) await page.keyboard.press('Escape');
    }
  }
  throw new Error('required parameters stayed marked after 25 fills');
}

test.describe('Erli: blocked on Review, fixed in the editor, published (#4456)', () => {
  test('every blocked row is fixed through Fix and the batch publishes', async ({
    page,
    world,
    api,
    env,
  }, testInfo) => {
    test.skip(!env.testErliLive, 'opt-in - set E2E_TEST_ERLI_LIVE=true');
    const erli = world.connectionFor(PlatformType.erli);
    test.skip(!erli, 'no ACTIVE Erli connection on this stack');
    test.skip(env.erliLiveProducts.length === 0, 'set E2E_ERLI_LIVE_PRODUCTS');
    const products = parseProducts(env.erliLiveProducts);
    test.skip(
      products.some((p) => p.categorySearch === ''),
      'give every product a category search: E2E_ERLI_LIVE_PRODUCTS=ol_product_x=Powerbanki',
    );
    const imageUrl = process.env.E2E_ERLI_LIVE_IMAGE_URL?.trim() || null;

    const wizard = new BulkOfferWizard(page);
    await page.goto(
      `/listings/bulk-create/wizard?productIds=${products.map((p) => p.id).join(',')}&connectionId=${erli!.id}`,
    );
    await wizard.completePlatformConfig({ requiresErliBuyabilityFields: true });
    await wizard.proceedButton.click();
    await expect(wizard.createOffersButton).toBeVisible({ timeout: 120_000 });

    const rows = page.locator('.bulk-review__prow');
    await expect(rows).toHaveCount(products.length, { timeout: 60_000 });

    await test.step('pick each product a category in the editor', async () => {
      for (const product of products) {
        const { name } = await api.products.getById(product.id);
        const row = rows.filter({ hasText: name });
        await row.locator('button.bulk-review__edit').click();
        const dialog = page.getByRole('dialog', { name: /^Edit (offer|product)\b/ });
        await expect(dialog).toBeVisible();
        await pickCategory(page, dialog, product.categorySearch);
        if (product === products[0]) await shot(page, testInfo, 'editor-category-picked');
        await dialog.getByRole('button', { name: 'Save all', exact: true }).click();
        await expect(dialog).toBeHidden({ timeout: 15_000 });
      }
    });

    await test.step('Review names what blocks each row', async () => {
      await expect(async () => {
        expect(await wizard.needsAttentionCount()).toBe(products.length);
      }).toPass({ timeout: 60_000 });
      await expect(wizard.createOffersButton).toBeDisabled();
      await shot(page, testInfo, 'review-before');
      const mark = errorMark(rows.first());
      await expect(mark).toBeVisible();
      await mark.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await mark.hover();
      await expect(page.locator('.review-blockers')).toBeVisible();
      await shot(page, testInfo, 'review-causes');
    });

    for (let index = 0; index < products.length; index += 1) {
      await test.step(`fix row ${index + 1} through its Fix button`, async () => {
        const row = rows.nth(index);
        await row.getByRole('button', { name: 'Fix', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: /^Edit (offer|product)\b/ });
        await expect(dialog).toBeVisible();

        if ((await dialog.locator('.bulk-editor__img-missing').count()) > 0) {
          test.skip(imageUrl === null, 'a product has no image - set E2E_ERLI_LIVE_IMAGE_URL');
          await dialog.getByRole('button', { name: 'Add image' }).click();
          await dialog.getByLabel('New image URL').fill(imageUrl!);
          await dialog.getByLabel('New image URL').press('Enter');
          await expect(dialog.locator('.bulk-editor__img-missing')).toHaveCount(0);
        }

        const section = dialog.locator('[data-focus-field="parameters"]');
        await expect(section).toBeVisible({ timeout: 60_000 });
        const firstMarked = section.locator('[aria-invalid="true"]').first();
        await expect(firstMarked).toBeVisible();
        if (index === 0) {
          await firstMarked.scrollIntoViewIfNeeded();
          await shot(page, testInfo, 'editor-marked');
        }
        await fillMarkedParameters(page, dialog);
        await expect(section.locator('[aria-invalid="true"]')).toHaveCount(0);
        if (index === 0) await shot(page, testInfo, 'editor-filled');

        await dialog.getByRole('button', { name: 'Save all', exact: true }).click();
        await expect(dialog).toBeHidden({ timeout: 15_000 });
      });
    }

    await test.step('every row is ready', async () => {
      await expect(async () => {
        expect(await wizard.needsAttentionCount()).toBe(0);
      }).toPass({ timeout: 60_000 });
      await expect(wizard.createOffersButton).toBeEnabled();
      await shot(page, testInfo, 'review-after');
    });

    const batchId = await test.step('publish', async () => {
      await wizard.createOffersButton.click();
      const guard = page.getByRole('dialog', { name: /already on / });
      if (await guard.isVisible().catch(() => false)) {
        await guard.getByRole('button').last().click();
      }
      if (!(await wizard.publishImmediatelyCheckbox.isChecked())) {
        await wizard.publishImmediatelyCheckbox.check();
      }
      const progress = await wizard.confirmCreation();
      await expect(async () => {
        const batch = await api.listings.bulkBatch(progress.batchId);
        expect(batch.status).toBe('completed');
        expect(batch.succeededCount).toBe(products.length);
      }).toPass({ timeout: 300_000, intervals: [5_000] });
      await shot(page, testInfo, 'batch');
      return progress.batchId;
    });

    await test.step('Erli reports every offer buyable once it has processed it', async () => {
      const batch = await api.listings.bulkBatch(batchId);
      const published = new Set(batch.records.map((r) => r.internalVariantId));
      const final: string[] = [];
      for (const product of products) {
        // Erli processes a new product asynchronously: right after create it
        // can report the category and the image as not accepted, and clears
        // them once it has placed the product and fetched the images. Buyable
        // means no problem left at all; a category problem that outlives that
        // window is the #4456 defect.
        let last = '';
        await expect(async () => {
          const views = await api.listings.productOfferStatus(product.id, erli!.id);
          const view = views.find((v) => published.has(v.internalVariantId));
          expect(view, `an offer of ${product.id} from this batch`).toBeDefined();
          const status = await api.listings.refreshOfferStatus(
            erli!.id,
            view!.externalOfferId,
            view!.internalVariantId,
          );
          expect(status.publicationStatus).not.toBeNull();
          const fresh = await api.listings.productOfferStatus(product.id, erli!.id);
          const problems =
            fresh.find((v) => v.internalVariantId === view!.internalVariantId)!.validationProblems ?? [];
          last = problems.map((p) => p.code).join(',') || 'no problems';
          expect(problems.map((p) => p.code)).toEqual([]);
        }).toPass({ timeout: READ_BACK_TIMEOUT_MS, intervals: [READ_BACK_INTERVAL_MS] });
        final.push(`${product.id}: ${last}`);
      }
      await testInfo.attach('erli-status', { body: final.join('\n'), contentType: 'text/plain' });
      await page.goto(`/listings?connectionId=${erli!.id}`);
      await page.waitForLoadState('networkidle');
      await shot(page, testInfo, 'listings-after');
    });
  });
});
