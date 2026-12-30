/**
 * Price changes: the queue, its dialogs, the bell and the menu (#3152)
 *
 * Issue flows 1-6 and 10-13. Every action goes through the real API; only the
 * end of a publish is written by the seed, because it needs a marketplace
 * account (see `finishPublishing`).
 *
 * @module tests/price-screens
 */
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { ApiClient } from '../../src/api/api-client';
import { test, expect } from '../../src/fixtures/test';
import {
  clearPriceScreens,
  finishPublishing,
  JACKET_ALLEGRO_PRICE,
  PRICE_CHANNELS,
  PRICE_EPISODES,
  seedPriceScreens,
} from '../../src/support/price-changes-seed';
import { shot } from '../../src/support/shot';

const QUEUE = '/listings/price-changes';
const PHONE = { width: 390, height: 844 };

const save = (page: Page, info: TestInfo, name: string): Promise<string> =>
  shot(page, info, `price-changes-${name}`, 'price-screens', false);
const row = (page: Page, id: string): Locator => page.locator(`#price-change-row-${id}`);

async function openQueue(page: Page, query = ''): Promise<void> {
  await page.goto(`${QUEUE}${query}`);
  await expect(page.getByTestId('price-change-row').first()).toBeVisible();
}

async function rowMenu(page: Page, id: string, entry: 'row-edit' | 'row-ignore'): Promise<void> {
  await row(page, id).getByTestId('row-more').click();
  await page.getByTestId(entry).click();
}

/** What the API holds, not what the screen says. */
async function modeOf(api: ApiClient, channelId: string): Promise<string> {
  const view = await api.connections.pricingSync(channelId);
  const own = view.sources.find((s) => s.sourceConnectionId === PRICE_CHANNELS.shop.id);
  return own?.effective.mode ?? view.default.mode;
}

test.beforeEach(async () => {
  await seedPriceScreens();
});
test.afterAll(async () => {
  await clearPriceScreens();
});

test.describe('the page', () => {
  test('lists changes once per product with every channel beside it', async ({ page }, info) => {
    await openQueue(page);
    await expect(page.getByTestId('price-change-row')).toHaveCount(6);
    const jacket = page.getByRole('rowheader', { name: /E2E rain jacket/ });
    await expect(jacket).toHaveCount(1);
    await expect(jacket).toHaveAttribute('rowspan', '3');
    await expect(jacket).toContainText('349.00 → PLN');
    await save(page, info, 'queue-populated');
  });

  test('shows loading, then a failed read with a retry that works', async ({ page }, info) => {
    let fail = true;
    let release = (): void => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/listings\/price-changes(\?|$)/, async (route) => {
      if (route.request().resourceType() === 'document') return route.fallback();
      if (!fail) return route.fallback();
      await held;
      return route.fulfill({ status: 500, json: { message: 'boom' } });
    });
    await page.goto(QUEUE);
    await expect(page.locator('[data-state="queue-loading"]')).toBeVisible();
    await save(page, info, 'queue-loading');

    release();
    await expect(page.locator('[data-state="queue-error"]')).toBeVisible({ timeout: 20_000 });
    await save(page, info, 'queue-error');
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('[data-state="queue-live"]')).toBeVisible();
  });

  test('says so when every price is up to date', async ({ page }, info) => {
    await seedPriceScreens({ empty: true });
    await page.goto(QUEUE);
    await expect(page.locator('[data-state="queue-empty"]')).toContainText('All prices are up to date');
    await save(page, info, 'queue-empty');
  });

  test('has its own place in the menu, with the number that waits', async ({ page }) => {
    await page.goto('/listings');
    const nav = page.getByRole('navigation', { name: 'Primary' });
    const link = nav.getByRole('link', { name: /Price changes/ });
    await expect(link).toHaveAttribute('href', QUEUE);
    // Six rows, one of them already being published.
    await expect(link).toContainText('5');
    // The listings page writes its saved view into the address once it loads; a click before that is lost.
    await expect(page).toHaveURL(/savedView=/);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${QUEUE}$`));
  });

  test('keeps old links working', async ({ page }) => {
    await page.goto(`/listings?view=queue&queueConn=${PRICE_CHANNELS.erli.id}`);
    await expect(page).toHaveURL(new RegExp(`${QUEUE}\\?queueConn=${PRICE_CHANNELS.erli.id}$`));
    await expect(page.getByTestId('price-change-row')).toHaveCount(2);
  });
});

test.describe('row states', () => {
  test('a price to decide has one button and a menu', async ({ page }, info) => {
    await openQueue(page);
    const pending = row(page, PRICE_EPISODES.jacketAllegro);
    await expect(pending).toHaveAttribute('data-state', 'row-pending');
    await expect(pending).toContainText('447.99');
    await expect(pending).toContainText('+11%');
    await expect(pending.getByTestId('row-accept')).toBeEnabled();
    await shot(pending, info, 'price-changes-row-pending', 'price-screens');
    await pending.getByTestId('row-more').click();
    await expect(page.getByTestId('row-edit')).toHaveText('Enter another price');
    await expect(page.getByTestId('row-ignore')).toHaveText('Keep the current price');
    await save(page, info, 'row-menu');
  });

  test('a price being published offers nothing to decide', async ({ page }, info) => {
    await openQueue(page);
    const sending = row(page, PRICE_EPISODES.mugPublishing);
    await expect(sending.getByTestId('row-publishing')).toHaveText('Publishing');
    await expect(sending.getByRole('button')).toHaveCount(0);
    await expect(sending.getByTestId('row-select')).toBeDisabled();
    await shot(sending, info, 'price-changes-row-publishing', 'price-screens');
  });

  test('a published price leaves the list', async ({ page }) => {
    await openQueue(page);
    await finishPublishing(PRICE_EPISODES.mugPublishing, 'published');
    await expect(row(page, PRICE_EPISODES.mugPublishing)).toHaveCount(0, { timeout: 10_000 });
  });

  test('a refused price comes back and is said out loud', async ({ page }, info) => {
    await openQueue(page);
    await expect(row(page, PRICE_EPISODES.mugPublishing)).toHaveAttribute('data-state', 'row-publishing');
    await finishPublishing(PRICE_EPISODES.mugPublishing, 'refused');
    await expect(page.getByText(/The price was not published: E2E travel mug/).first()).toBeVisible({ timeout: 10_000 });
    await expect(row(page, PRICE_EPISODES.mugPublishing).getByTestId('row-accept')).toBeEnabled();
    await save(page, info, 'row-publish-failed');
  });

  test('a kept price can be undone for real', async ({ page }, info) => {
    await openQueue(page);
    const lamp = row(page, PRICE_EPISODES.lampErli);
    const kept = page.waitForResponse((r) => r.url().endsWith(`${PRICE_EPISODES.lampErli}/ignore`));
    await rowMenu(page, PRICE_EPISODES.lampErli, 'row-ignore');
    expect((await kept).ok()).toBe(true);
    await expect(lamp.getByTestId('row-note')).toHaveText('The current price stays.');
    await shot(lamp, info, 'price-changes-row-kept', 'price-screens');

    await lamp.getByTestId('row-undo').click();
    await expect(lamp).toHaveAttribute('data-state', 'row-pending');
    await page.reload();
    await expect(lamp).toHaveAttribute('data-state', 'row-pending');
  });

  test('another currency blocks the price and says where to set it', async ({ page }, info) => {
    await openQueue(page);
    const euro = row(page, PRICE_EPISODES.jacketEuro);
    await expect(euro).toHaveAttribute('data-state', 'row-blocked');
    await expect(euro.getByTestId('row-note')).toHaveText(
      'The shop prices in PLN, this channel in EUR. Set the price in E2E prices euro shop.'
    );
    await expect(euro.getByTestId('row-accept')).toHaveCount(0);
    await shot(euro, info, 'price-changes-row-blocked', 'price-screens');
  });

  test('an unknown currency is set on the connection, and the price is free to go', async ({ page }, info) => {
    await openQueue(page);
    const backpack = row(page, PRICE_EPISODES.backpackUnknown);
    await expect(backpack.getByTestId('row-note')).toContainText("We don't know this channel's currency.");
    await backpack.getByRole('link', { name: 'Set the currency' }).click();

    const currency = page.locator('#channel-currency select');
    await expect(currency).toBeInViewport();
    await expect(currency).toBeFocused();
    await expect(currency).toHaveValue('');
    await currency.selectOption('PLN');
    await save(page, info, 'channel-currency');
    await page.getByRole('button', { name: /^Save/ }).first().click();

    await expect(async () => {
      await openQueue(page);
      await expect(backpack).toHaveAttribute('data-state', 'row-pending', { timeout: 2000 });
    }).toPass({ timeout: 15_000 });
  });
});

test.describe('filters', () => {
  test('narrow by channel, direction and size, together and from the address', async ({ page }, info) => {
    await openQueue(page, `?queueConn=${PRICE_CHANNELS.erli.id}`);
    await expect(page.getByTestId('price-change-row')).toHaveCount(2);
    await openQueue(page, `?queueConn=${PRICE_CHANNELS.erli.id}&dir=down`);
    await expect(row(page, PRICE_EPISODES.lampErli)).toBeVisible();
    await expect(page.getByTestId('price-change-row')).toHaveCount(1);
    // -7.75%: a decrease, but not a big one.
    await page.goto(`${QUEUE}?queueConn=${PRICE_CHANNELS.erli.id}&dir=down&big=1`);
    await expect(page.getByText('Nothing matches these filters')).toBeVisible();
    await save(page, info, 'queue-no-match');
    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(page.getByTestId('price-change-row')).toHaveCount(6);
  });

  test('are set from the panel, which counts each channel', async ({ page }, info) => {
    await openQueue(page);
    await page.getByRole('button', { name: /^Filters/ }).click();
    const erli = page.getByRole('radio', { name: /E2E prices Erli/ });
    await expect(erli).toBeVisible();
    await save(page, info, 'filters');
    await page.getByRole('dialog').locator('label').filter({ hasText: 'E2E prices Erli' }).click();
    await page.getByRole('button', { name: /^Show/ }).click();
    await expect(page).toHaveURL(new RegExp(`queueConn=${PRICE_CHANNELS.erli.id}`));
    await expect(page.getByTestId('price-change-row')).toHaveCount(2);
  });
});

test.describe('one price', () => {
  test('is published after a confirmation and then shows as publishing', async ({ page }, info) => {
    await openQueue(page);
    await row(page, PRICE_EPISODES.jacketAllegro).getByTestId('row-accept').click();
    const dialog = page.getByTestId('dialog-single-accept');
    await expect(dialog).toContainText('447.99');
    await expect(dialog).toContainText('401.99');
    await save(page, info, 'dialog-publish');
    await dialog.getByRole('button', { name: 'Publish' }).click();
    await expect(row(page, PRICE_EPISODES.jacketAllegro).getByTestId('row-publishing')).toBeVisible();
    await expect(dialog).toHaveCount(0);
  });

  test('can turn asking off for its channel, and Undo turns it back on', async ({ page, api }, info) => {
    await openQueue(page);
    expect(await modeOf(api, PRICE_CHANNELS.allegro.id)).toBe('manual');
    await row(page, PRICE_EPISODES.jacketAllegro).getByTestId('row-accept').click();
    const dialog = page.getByTestId('dialog-single-accept');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText('Later changes go out without asking').first()).toBeVisible();
    await save(page, info, 'automatic-undo');
    expect(await modeOf(api, PRICE_CHANNELS.allegro.id)).toBe('automatic');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => modeOf(api, PRICE_CHANNELS.allegro.id)).toBe('manual');
  });

  test('can be typed by hand, with the wrong ones refused', async ({ page }, info) => {
    await openQueue(page);
    await rowMenu(page, PRICE_EPISODES.jacketAllegro, 'row-edit');
    const dialog = page.getByTestId('dialog-edit-price');
    const input = dialog.getByLabel('Price including VAT');
    const publish = dialog.getByRole('button', { name: 'Publish' });
    await expect(input).toHaveValue(String(JACKET_ALLEGRO_PRICE));
    await save(page, info, 'dialog-own-price');

    for (const wrong of ['', '0', '-5', 'abc']) {
      await input.fill(wrong);
      await expect(publish).toBeDisabled();
      await expect(dialog.getByRole('alert')).toBeVisible();
    }
    await save(page, info, 'dialog-own-price-error');
    await input.fill('900');
    await expect(dialog.getByText(/far from the rule's price/)).toBeVisible();
    await expect(publish).toBeEnabled();

    await input.fill('399.50');
    const sent = page.waitForRequest((r) => r.url().endsWith(`${PRICE_EPISODES.jacketAllegro}/edit`));
    await publish.click();
    expect((await sent).postDataJSON()).toMatchObject({ manualPriceOverride: 399.5 });
    const edited = row(page, PRICE_EPISODES.jacketAllegro);
    await expect(edited.getByTestId('row-publishing')).toBeVisible();
    await expect(edited).toContainText('399.50');
  });
});

test.describe('several prices', () => {
  test('are picked, listed and published together', async ({ page, api }, info) => {
    await openQueue(page);
    await page.getByRole('checkbox', { name: 'Select all' }).check();
    // Three can go: the rest are blocked or already on their way.
    await expect(page.getByRole('region', { name: '3 prices selected' })).toBeVisible();
    await save(page, info, 'selected');
    await page.getByRole('region', { name: '3 prices selected' }).getByRole('button', { name: 'Publish' }).click();

    const dialog = page.getByTestId('dialog-bulk-accept');
    await expect(dialog.getByRole('listitem')).toHaveCount(3);
    await expect(dialog.getByRole('checkbox')).toHaveCount(1);
    await save(page, info, 'dialog-publish-several');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Publish' }).click();

    await expect(page.getByTestId('row-publishing')).toHaveCount(4);
    await save(page, info, 'publishing-several');
    expect(await modeOf(api, PRICE_CHANNELS.allegro.id)).toBe('automatic');
    expect(await modeOf(api, PRICE_CHANNELS.erli.id)).toBe('automatic');
  });

  test('settle one by one', async ({ page }) => {
    await openQueue(page);
    await page.getByRole('checkbox', { name: 'Select all' }).check();
    await page.getByRole('region', { name: /prices selected/ }).getByRole('button', { name: 'Publish' }).click();
    await page.getByTestId('dialog-bulk-accept').getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByTestId('row-publishing')).toHaveCount(4);
    await finishPublishing(PRICE_EPISODES.jacketAllegro, 'published');
    await expect(page.getByTestId('row-publishing')).toHaveCount(3, { timeout: 10_000 });
    await finishPublishing(PRICE_EPISODES.lampErli, 'published');
    await expect(page.getByTestId('row-publishing')).toHaveCount(2, { timeout: 10_000 });
  });

  test('can keep their current prices', async ({ page }) => {
    await openQueue(page);
    for (const id of [PRICE_EPISODES.jacketErli, PRICE_EPISODES.lampErli]) {
      await row(page, id).getByTestId('row-select').check();
    }
    await page.getByRole('region', { name: '2 prices selected' }).getByRole('button', { name: 'Keep current' }).click();
    for (const id of [PRICE_EPISODES.jacketErli, PRICE_EPISODES.lampErli]) {
      await expect(row(page, id)).toHaveAttribute('data-state', 'row-ignored');
    }
  });
});

test('the bell has one entry with the largest change, and it opens the list', async ({ page }, info) => {
  await page.goto('/listings');
  await page.getByRole('button', { name: /notifications/i }).first().click();
  const entry = page.getByText('Price changes to decide: 5');
  await expect(entry).toBeVisible();
  await expect(page.getByText(/Largest in .*→/)).toBeVisible();
  await save(page, info, 'bell');
  await page.getByRole('link', { name: 'Open the list' }).or(page.getByRole('button', { name: 'Open the list' })).first().click();
  await expect(page).toHaveURL(new RegExp(`${QUEUE}$`));
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test('fits the screen, with controls big enough for a finger', async ({ page }, info) => {
    await openQueue(page);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(PHONE.width);
    for (const testId of ['row-accept', 'row-more']) {
      const box = await page.getByTestId(testId).first().boundingBox();
      expect(Math.round(box?.height ?? 0), testId).toBeGreaterThanOrEqual(44);
    }
    await save(page, info, 'mobile-queue');
  });

  test('picks several from the menu and leaves the last row readable', async ({ page }, info) => {
    await openQueue(page);
    await expect(page.getByTestId('row-select')).toHaveCount(0);
    await page.getByTestId('queue-more').click();
    await page.getByText('Select several').click();
    for (const id of [PRICE_EPISODES.jacketAllegro, PRICE_EPISODES.lampErli]) {
      await row(page, id).getByTestId('row-select').check();
    }
    const bar = page.getByRole('region', { name: '2 prices selected' });
    await page.getByTestId('price-change-row').last().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const [barBox, rowBox] = await Promise.all([
      bar.boundingBox(),
      page.getByTestId('price-change-row').last().boundingBox(),
    ]);
    expect((rowBox?.y ?? 0) + (rowBox?.height ?? 0)).toBeLessThanOrEqual(barBox?.y ?? 0);
    await save(page, info, 'mobile-selected');

    await bar.getByRole('button', { name: 'Publish' }).click();
    const dialog = page.getByTestId('dialog-bulk-accept');
    await expect(dialog).toBeVisible();
    await save(page, info, 'mobile-dialog');
    const box = await dialog.boundingBox();
    expect(box?.width).toBeLessThanOrEqual(PHONE.width);
  });
});

test.describe('without the right to change prices', () => {
  test('a viewer sees the prices and no actions', async ({ page, env }, info) => {
    test.skip(!env.viewerUser || !env.viewerPass, 'E2E_VIEWER_USER and E2E_VIEWER_PASS are not set');
    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByLabel(/username|e-mail/i).first().fill(env.viewerUser!);
    await page.getByLabel(/^password/i).first().fill(env.viewerPass!);
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await openQueue(page);
    await expect(page.getByTestId('row-accept')).toHaveCount(0);
    await expect(page.getByTestId('row-more')).toHaveCount(0);
    await expect(page.locator('.prices-queue').getByRole('checkbox')).toHaveCount(0);
    await save(page, info, 'read-only');

    await page.goto(`/connections/${PRICE_CHANNELS.allegro.id}/pricing-sync`);
    await expect(page.getByTestId('pricing-read-only')).toBeVisible();
    await expect(page.getByLabel('Price in the channel')).toBeDisabled();
    await save(page, info, 'settings-read-only');
  });
});
