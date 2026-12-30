/**
 * Orders: the order detail page against its approved look (#4286)
 *
 * Every API read is answered by `order-detail-fixtures.ts`, so the page shows the
 * same three orders on any web build and nothing on the stack is read or written.
 * Each screen is compared with a reference PNG in
 * `docs/plans/mockups/order-detail/`: 1440 px and a 400 px touch phone, light and
 * dark. Overview and Shipping are checked for all three orders; the other tabs do
 * not depend on the order's state, so they are checked once.
 *
 * After an intended change of look, rewrite the references and review them in the
 * diff: `E2E_UPDATE_REFERENCES=1 pnpm exec playwright test --project=orders order-detail-visual`.
 *
 * @module tests/orders
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { ORDER_SITUATIONS, openSampleOrder, type OrderSituation } from '../../src/support/order-detail-fixtures';
import { coarsePng, diffPng, distinctColours } from '../../src/support/pixel-diff';

const REFERENCES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../docs/plans/mockups/order-detail',
);
const UPDATE = process.env.E2E_UPDATE_REFERENCES === '1';
/** Room for font smoothing between machines. A moved card or a missing button is far above it. */
const MAX_DIFFERENT = 0.02;

const ALL_TABS = ['overview', 'shipping', 'returns', 'notes', 'history', 'technical'];
const TABS: Record<OrderSituation, readonly string[]> = {
  ready: ALL_TABS,
  held: ['overview', 'shipping'],
  cancelled: ['overview', 'shipping'],
};
const DEVICES = [
  { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
  { name: 'phone', use: { viewport: { width: 400, height: 860 }, isMobile: true, hasTouch: true } },
] as const;

async function openTab(page: Page, tab: string): Promise<void> {
  const trigger = page.locator(`#order-tab-${tab}`);
  await trigger.click();
  await expect(trigger).toHaveAttribute('data-state', 'active');
}

/** The page's own area, all of it in one viewport: a `fullPage` screenshot switches touch emulation off. */
async function screenshot(page: Page, width: number): Promise<Buffer> {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width, height });
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(400);
  // The page only: a change to the menu or the top bar is not a change to this page.
  const clip = await page.locator('main .page-layout').boundingBox();
  if (!clip) throw new Error('the order page is not on screen');
  return page.screenshot({ animations: 'disabled', clip });
}

for (const device of DEVICES) {
  test.describe(`order detail look: ${device.name} (#4286)`, () => {
    test.use({ ...device.use, timezoneId: 'Europe/Warsaw', storageState: { cookies: [], origins: [] } });

    for (const situation of ORDER_SITUATIONS) {
      for (const theme of ['light', 'dark'] as const) {
        test(`should match the references for a ${situation} order in the ${theme} theme`, async ({ page }, info) => {
          await openSampleOrder(page, situation, { theme });
          await expect(page.locator('.order-header--card')).toBeVisible();
          for (const tab of TABS[situation]) {
            await page.setViewportSize(device.use.viewport);
            await openTab(page, tab);
            const live = await screenshot(page, device.use.viewport.width);
            expect(distinctColours(live), `the ${tab} screenshot is blank`).toBeGreaterThan(8);
            const name = `${situation}-${tab}.${device.name}.${theme}`;
            const file = path.join(REFERENCES, `${name}.png`);
            if (UPDATE) {
              await mkdir(REFERENCES, { recursive: true });
              await writeFile(file, coarsePng(live));
              continue;
            }
            const { ratio, image } = diffPng(live, await readFile(file));
            await info.attach(`${name} (${(ratio * 100).toFixed(2)}% different)`, { body: image, contentType: 'image/png' });
            expect.soft(ratio, `share of different pixels in ${name}`).toBeLessThan(MAX_DIFFERENT);
          }
        });
      }
    }
  });
}

test.describe('order detail on a phone (#4286)', () => {
  test.use({ ...DEVICES[1].use, storageState: { cookies: [], origins: [] } });

  test('should stack the cards, fit every price and scroll the strip to the open tab', async ({ page }) => {
    await openSampleOrder(page, 'held');
    await expect(page.locator('.order-pricing tbody td').first()).toBeVisible();
    const boxes = await page.locator('.order-detail__overview-grid .order-detail__card:not(:empty)').evaluateAll(
      (cards) => cards.map((card) => card.getBoundingClientRect()).map(({ top, bottom, right }) => ({ top, bottom, right })),
    );
    expect(boxes.length).toBeGreaterThan(3);
    const sorted = [...boxes].sort((a, b) => a.top - b.top);
    sorted.slice(1).forEach((box, i) => {
      expect(box.top, 'two cards overlap').toBeGreaterThanOrEqual((sorted[i]?.bottom ?? 0) - 1);
    });
    const right = await page.locator('.order-pricing tbody td').evaluateAll((cells) => Math.max(...cells.map((c) => c.getBoundingClientRect().right)));
    expect(right).toBeLessThanOrEqual(400);

    await openTab(page, 'history');
    await expect(page.locator('#order-tab-history')).toBeInViewport({ ratio: 0.95 });
  });

  test('should give every control a 44 px touch area', async ({ page }) => {
    await openSampleOrder(page, 'held');
    for (const tab of ['overview', 'shipping']) {
      await openTab(page, tab);
      await page.locator('main details').evaluateAll((all) => { all.forEach((el) => { el.setAttribute('open', ''); }); });
      const small = await page.locator('main :is(button, a, summary)').evaluateAll((controls) =>
        controls
          .filter((el) => {
            el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
            const box = el.getBoundingClientRect();
            if (box.width === 0 || box.height === 0) return false;
            const hit = (dy: number): boolean => {
              const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2 + dy);
              return top !== null && el.contains(top);
            };
            return !(hit(-20.5) && hit(20.5));
          })
          .map((el) => (el.textContent || el.getAttribute('aria-label') || '').trim()),
      );
      expect(small, `controls under 44 px on ${tab}`).toEqual([]);
    }
  });
});

test.describe('order detail on a small laptop (#4286)', () => {
  test.use({ viewport: { width: 1024, height: 900 }, storageState: { cookies: [], origins: [] } });

  test('should put the side cards under the line items, so every price fits', async ({ page }) => {
    await openSampleOrder(page, 'ready');
    await expect(page.locator('.order-pricing tbody td').first()).toBeVisible();
    const main = await page.locator('.order-detail__overview-main').boundingBox();
    const side = await page.locator('.order-detail__overview-side').boundingBox();
    expect(side?.y ?? 0).toBeGreaterThanOrEqual((main?.y ?? 0) + (main?.height ?? 0));
    const overflow = await page.locator('.order-pricing .data-table__container').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test.describe('order detail: only actions that apply (#4286)', () => {
  test.use({ viewport: { width: 1440, height: 1000 }, storageState: { cookies: [], origins: [] } });

  test('should not call the ordinary next step a problem', async ({ page }) => {
    await openSampleOrder(page, 'ready');
    await expect(page.getByTestId('order-next-step')).toHaveAttribute('data-kind', 'ready-to-ship');
    await expect(page.locator('.order-header__issues')).toHaveCount(0);
  });

  test('should not say ready to ship on a held order', async ({ page }) => {
    await openSampleOrder(page, 'held');
    await expect(page.locator('.order-header__issues')).toHaveText('Wszystkie problemy (1)');
    await expect(page.locator('.order-header--card')).not.toContainText('Gotowe do wysyłki');
  });

  test('should not offer packing or a carrier change on a cancelled order', async ({ page }) => {
    await openSampleOrder(page, 'cancelled');
    await expect(page.getByTestId('order-delivery-route-origin')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Oznacz jako spakowane' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Zmień, kto wysyła' })).toHaveCount(0);
  });

  test('should offer the label to an operator and not to a read-only session', async ({ page }) => {
    await openSampleOrder(page, 'ready');
    const label = page.locator('.order-header__actions').getByRole('button', { name: 'Wygeneruj etykietę' });
    await expect(label).toBeVisible();
    await page.unrouteAll();
    await openSampleOrder(page, 'ready', { viewer: true });
    await expect(page.locator('.order-header--card')).toBeVisible();
    await expect(label).toHaveCount(0);
  });
});
