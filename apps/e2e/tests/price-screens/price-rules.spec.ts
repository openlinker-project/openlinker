/**
 * A channel's price rules, the two lists that lead to them, and prices that
 * went out without asking (#3152, issue flows 7-9)
 *
 * @module tests/price-screens
 */
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import {
  clearPriceScreens,
  PRICE_CHANNELS,
  seedAutoAppliedPrice,
  seedPriceScreens,
} from '../../src/support/price-changes-seed';
import { shot } from '../../src/support/shot';

const RULES = `/connections/${PRICE_CHANNELS.allegro.id}/pricing-sync`;
const save = (page: Page, info: TestInfo, name: string): Promise<string> =>
  shot(page, info, `price-changes-${name}`, 'price-screens', false);

test.beforeEach(async () => {
  await seedPriceScreens();
});
test.afterAll(async () => {
  await clearPriceScreens();
});

test('rules show their effect and are saved in one go', async ({ page }, info) => {
  await page.goto(RULES);
  await expect(page.getByRole('heading', { name: 'Prices in E2E prices Allegro' })).toBeVisible();
  await expect(page.getByLabel('Price in the channel')).toHaveValue('markup');
  await expect(page.locator('#rule-example')).toContainText('114.99');
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await save(page, info, 'connection-settings');

  await page.getByLabel('Percent').fill('23.5');
  await expect(page.locator('#rule-example')).toContainText('123.99');
  await page.locator('#conn-mode-switch').getByRole('radio', { name: 'Publish at once' }).click();
  await save(page, info, 'connection-settings-unsaved');

  const patches: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && r.url().endsWith('/pricing-sync')) patches.push(r.url());
  });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  expect(patches).toHaveLength(1);

  await page.reload();
  await expect(page.getByLabel('Percent')).toHaveValue('23.5');
  await expect(
    page.locator('#conn-mode-switch').getByRole('radio', { name: 'Publish at once' })
  ).toHaveAttribute('aria-checked', 'true');
});

test('changes can be taken back, and a wrong percentage cannot be saved', async ({ page }) => {
  await page.goto(RULES);
  await page.getByLabel('Price in the channel').selectOption('margin');
  await page.getByLabel('Percent').fill('150');
  await expect(page.getByRole('alert')).toHaveText('The margin must be below 100%.');
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByLabel('Price in the channel')).toHaveValue('markup');
  await expect(page.getByRole('button', { name: 'Discard changes' })).toHaveCount(0);
});

test('a shop can have separate rules, and losing them needs a yes', async ({ page }, info) => {
  await page.goto(RULES);
  const toggle = page.getByTestId('source-own-toggle');
  await toggle.click();
  const own = page.locator(`#source-row-body-${PRICE_CHANNELS.shop.id}`);
  await expect(own.locator('select').first()).toHaveValue('markup');
  await own.locator('select').first().selectOption('passthrough');
  await save(page, info, 'connection-settings-source-expanded');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await page.reload();
  await expect(toggle).toBeChecked();

  await toggle.click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Remove the separate rules?')).toBeVisible();
  await page.getByRole('button', { name: 'Remove and save' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await page.reload();
  await expect(toggle).not.toBeChecked();
});

test('waiting changes lead to the queue of this channel', async ({ page }) => {
  await page.goto(RULES);
  await page.getByRole('link', { name: /price change.* for a decision/ }).click();
  await expect(page).toHaveURL(new RegExp(`/listings/price-changes\\?queueConn=${PRICE_CHANNELS.allegro.id}$`));
});

test('the shop lists its channels, read only, and a channel opens its rules', async ({ page }, info) => {
  await page.goto(`/connections/${PRICE_CHANNELS.shop.id}/pricing-sync`);
  const list = page.locator('#source-page-list');
  await expect(list.getByRole('link')).toHaveCount(4);
  await expect(list.getByRole('link', { name: /E2E prices Allegro/ })).toContainText('15% markup, ends in .99');
  await expect(list.locator('button, input, select')).toHaveCount(0);
  await save(page, info, 'source-rollup');
  await list.getByRole('link', { name: /E2E prices Allegro/ }).click();
  await expect(page).toHaveURL(new RegExp(`${RULES}\\?source=${PRICE_CHANNELS.shop.id}$`));
  await expect(page.locator(`#source-row-name-${PRICE_CHANNELS.shop.id}`)).toBeInViewport();
});

test('the queue lists every channel with its rule', async ({ page }, info) => {
  await page.goto('/listings/price-changes');
  await page.getByRole('button', { name: 'Price rules' }).click();
  const dialog = page.getByTestId('dialog-picker');
  const allegro = dialog.getByRole('link', { name: /E2E prices Allegro/ });
  await expect(allegro).toContainText('15% markup, ends in .99');
  await expect(allegro).toContainText('asks first');
  await save(page, info, 'connection-picker');
  await allegro.click();
  await expect(page).toHaveURL(new RegExp(`${RULES}$`));
  await expect(dialog).toHaveCount(0);
});

test('prices that went out without asking stay in sight', async ({ page, api }, info) => {
  await api.connections.updatePricingSync(PRICE_CHANNELS.allegro.id, {
    default: { mode: 'automatic', rule: { type: 'markup', percent: 15, rounding: 'endingIn99' } },
    sourceOverrides: {},
  });
  await seedAutoAppliedPrice();
  await page.goto('/listings/price-changes');
  const note = page.locator('#auto-applied-note');
  await expect(note).toContainText('1 price recently went out without asking.');
  await save(page, info, 'auto-applied-note');
  await note.getByRole('button').click();
  const dialog = page.getByTestId('dialog-auto-applied');
  await expect(dialog).toContainText('E2E desk lamp');
  await expect(dialog).toContainText('130.99');
  await save(page, info, 'auto-applied-dialog');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the rules fit, and Save stays within reach', async ({ page }, info) => {
    await page.goto(RULES);
    await page.getByLabel('Percent').fill('18');
    await expect(page.getByRole('button', { name: 'Save' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await save(page, info, 'mobile-settings');
  });

  test('the cost list fits in Polish too, where the tabs are longest', async ({ page }, info) => {
    await page.addInitScript(() => localStorage.setItem('openlinker.locale', 'pl'));
    await page.goto('/products/cost-prices?tab=all&q=E2E-PRICE');
    await expect(page.getByTestId('cost-worklist-input-e2e-price-jacket')).toBeInViewport();
    // The page clips sideways, so its scroll width cannot tell; the screen's own box can.
    const box = await page.getByTestId('cost-worklist-state').boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(390);
    await save(page, info, 'mobile-costs');
  });
});

test('purchase costs are typed straight into the list', async ({ page }, info) => {
  await page.goto('/products/cost-prices?tab=all&q=E2E-PRICE');
  const jacket = page.getByTestId('cost-worklist-input-e2e-price-jacket');
  await expect(jacket).toBeVisible();
  await jacket.fill('180,50');
  await save(page, info, 'costs');
  await jacket.press('Enter');
  await expect(page.getByTestId('cost-worklist-saved-e2e-price-jacket')).toHaveText('Saved');
  await expect(jacket).toHaveValue('180.50');
  await expect(page.locator('.prices-cost input:focus')).toHaveCount(1);
  await save(page, info, 'costs-saved');
  await page.goto('/products/cost-prices?tab=has-cost&q=E2E-PRICE-JACKET');
  await expect(jacket).toHaveValue('180.50');
});
