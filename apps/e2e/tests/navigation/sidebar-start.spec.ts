/**
 * Navigation: new sidebar and Start page (#4555, epic #4550)
 *
 * Proves the sidebar variant F and the Start page behave as the approved
 * mockup describes, on a real stack:
 *   - group headings and the pinned section;
 *   - the sidebar folds to its icon strip, the page takes the freed width, and
 *     both the fold and a closed group survive a reload (#4725);
 *   - a parent's NAME opens its index page and its submenu, the CHEVRON only
 *     toggles (aria-expanded) and never navigates;
 *   - a pinned entry survives a reload (pins live in localStorage);
 *   - a closed parent shows its children's attention counts rolled up;
 *   - the Start page renders the orders card and the four tiles, its busy
 *     state (skeleton, aria-busy) and its clear sentence;
 *   - the mobile drawer slides out (data-closing) before it closes.
 *
 * Read-only against the stack: the only state touched is this browser's own
 * localStorage (open submenus, pins, fold, closed groups), reset by every test.
 *
 * @module tests/navigation
 */
import type { Locator, Page, Route } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { gotoWhenAppMounted } from '../../src/support/navigation';

// 'ol.nav.open.v1' / 'ol.nav.pins.v1' are OPEN_SUBMENUS_KEY / PINS_KEY in
// apps/web/src/app/app-shell.tsx.
const OPEN_KEY = 'ol.nav.open.v1';
const PINS_KEY = 'ol.nav.pins.v1';
const CLOSED_GROUPS_KEY = 'ol.nav.groups.closed.v1';
const COLLAPSED_KEY = 'ol.nav.collapsed.v1';

const primaryNav = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Primary', exact: true });

/**
 * A parent row. Matched on its own label, so a child's label cannot select it.
 * A parent with its own page is a split row (name link + chevron button); one
 * without (Diagnostics) is a single button that only toggles.
 */
const parentRow = (nav: Locator, label: string): Locator =>
  nav
    .locator('li.shell-nav__parent')
    .filter({
      has: nav.page().locator('.shell-nav__link-label', { hasText: new RegExp(`^${label}$`) }),
    });

/** The control carrying aria-expanded for a parent: its chevron, or the whole row. */
const toggleOf = (nav: Locator, label: string): Locator =>
  parentRow(nav, label).locator('[aria-expanded]').first();

/** Sum of the red attention pills inside `scope` (0 when none). */
async function attentionSum(scope: Locator): Promise<number> {
  const texts = await scope.locator('.shell-nav__link-count--alert').allInnerTexts();
  return texts.reduce((sum, text) => sum + Number(text.replace(/\D/g, '')), 0);
}

/** Opens `path` with no submenu open and no pins, so each test starts the same. */
async function openClean(page: Page, path: string): Promise<void> {
  await gotoWhenAppMounted(page, path);
  await page.evaluate(
    (keys) => {
      for (const key of keys) window.localStorage.setItem(key, '[]');
    },
    [OPEN_KEY, PINS_KEY, CLOSED_GROUPS_KEY, COLLAPSED_KEY]
  );
  await gotoWhenAppMounted(page, path);
}

test.describe('navigation: sidebar', () => {
  test('shows the top block, the pinned section and the group headings', async ({ page }) => {
    await openClean(page, '/');
    const nav = primaryNav(page);
    for (const top of ['Start', 'Analytics']) {
      await expect(nav.getByRole('link', { name: top, exact: true }).first()).toBeVisible();
    }
    await expect(page.getByRole('region', { name: 'Pinned' })).toBeVisible();
    for (const heading of ['Sales', 'Catalog', 'Warehouse & shipping', 'Administration']) {
      await expect(nav.locator('.shell-nav__label-text', { hasText: heading }).first()).toHaveText(
        heading
      );
    }
  });

  test('the parent name opens its page and its submenu', async ({ page }) => {
    await openClean(page, '/');
    const nav = primaryNav(page);
    const toggle = toggleOf(nav, 'Orders');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await parentRow(nav, 'Orders').locator('.shell-nav__split > a').click();

    await expect(page).toHaveURL(/\/orders$/);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAccessibleName('Collapse: Orders');
    await expect(nav.locator('.shell-nav__sub[data-open]').first()).toBeVisible();
  });

  test('the chevron toggles the submenu without navigating', async ({ page }) => {
    await openClean(page, '/');
    const nav = primaryNav(page);
    const toggle = nav.getByRole('button', { name: /^(Expand|Collapse): Products$/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAccessibleName('Collapse: Products');
    await expect(page).toHaveURL(/\/$/);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page).toHaveURL(/\/$/);
  });

  test('folds to icons, gives the page the width, and keeps submenus one hover away', async ({
    page,
  }) => {
    await openClean(page, '/orders');
    const content = page.locator('.shell-main > .shell-content');
    const box = async (): Promise<{ left: number; right: number }> => {
      const { x, width } = (await content.boundingBox())!;
      return { left: x, right: x + width };
    };
    const wide = await box();

    await page.getByRole('button', { name: 'Collapse menu' }).click();
    await expect(page.getByRole('button', { name: 'Expand menu' })).toBeVisible();
    // The left edge follows the menu, the right edge stays.
    await expect.poll(async () => (await box()).left).toBeLessThan(wide.left - 150);
    expect(Math.abs((await box()).right - wide.right)).toBeLessThan(2);

    await primaryNav(page).locator('[data-rail-item="products"] .shell-nav__link').hover();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Products', exact: true })).toBeVisible();
    await menu.getByRole('menuitemcheckbox', { name: 'Pin: Products' }).click();

    await gotoWhenAppMounted(page, '/orders');
    await page.getByRole('button', { name: 'Expand menu' }).click();
    const pinned = page.getByRole('region', { name: 'Pinned' });
    await expect(pinned.getByRole('link', { name: /^Products/ })).toBeVisible();
  });

  test('a closed group stays closed after a reload', async ({ page }) => {
    await openClean(page, '/');
    const heading = primaryNav(page).getByRole('button', { name: 'Catalog', exact: true });
    await expect(heading).toHaveAttribute('aria-expanded', 'true');
    await heading.click();
    await expect(heading).toHaveAttribute('aria-expanded', 'false');

    await gotoWhenAppMounted(page, '/');
    await expect(heading).toHaveAttribute('aria-expanded', 'false');
    await expect(primaryNav(page).getByRole('link', { name: /^Listings/ })).toHaveCount(0);
  });

  test('a pinned entry survives a reload', async ({ page }) => {
    await openClean(page, '/');
    const nav = primaryNav(page);
    const pinned = page.getByRole('region', { name: 'Pinned' });
    await expect(pinned.getByRole('link', { name: /^Customers/ })).toHaveCount(0);

    await nav
      .getByRole('link', { name: /^Customers/ })
      .first()
      .hover();
    await nav.getByRole('button', { name: 'Pin: Customers' }).click();
    await expect(pinned.getByRole('link', { name: /^Customers/ })).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(pinned.getByRole('link', { name: /^Customers/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Unpin: Customers' }).first()).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('a closed parent rolls up its children attention counts', async ({ page }) => {
    await openClean(page, '/');
    const nav = primaryNav(page);
    const row = parentRow(nav, 'Diagnostics');
    const toggle = toggleOf(nav, 'Diagnostics');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // Open: every child carries its own pill; the parent row shows only its own page's.
    const own = await attentionSum(row.locator('.shell-nav__split, .shell-nav__subhead').first());
    const children = await attentionSum(row.locator('.shell-nav__sub'));
    test.skip(
      children === 0,
      'No failed jobs or webhooks on this stack, so there is nothing to roll up.'
    );

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect
      .poll(() => attentionSum(row.locator('.shell-nav__split, .shell-nav__subhead').first()))
      .toBe(own + children);
  });
});

test.describe('navigation: Start page', () => {
  test('renders the orders card and the Help card', async ({ page }) => {
    await gotoWhenAppMounted(page, '/');
    await expect(page.getByRole('heading', { name: 'Start', exact: true })).toBeVisible();
    const orders = page.getByRole('region', { name: "Today's orders" });
    await expect(orders).toBeVisible();
    // Not links: "To pack" has none on an install without the pack bench.
    for (const stage of ['New', 'To pack', 'Packed', 'Shipped', 'Delivered']) {
      await expect(orders.locator('.start-pipe__label', { hasText: stage }).first()).toHaveText(
        stage
      );
    }
    // The Sales, Catalogue and Automations tiles left Start; Help took their place.
    for (const gone of ['Sales', 'Catalogue and offers', 'Automations']) {
      await expect(page.getByRole('region', { name: gone, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('region', { name: 'Help', exact: true })).toBeVisible();
  });

  test('shows a skeleton while the orders read is in flight', async ({ page }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/v1/orders/pipeline-summary**', async (route: Route) => {
      await held;
      await route.continue();
    });

    await gotoWhenAppMounted(page, '/');
    const orders = page.getByRole('region', { name: "Today's orders" });
    await expect(orders).toHaveAttribute('aria-busy', 'true');
    await expect(orders.getByRole('status')).toBeVisible();

    release();
    await expect(orders).not.toHaveAttribute('aria-busy', 'true');
    await expect(orders.getByRole('status')).toHaveCount(0);
  });

  test('says nothing is waiting when every read is clear', async ({ page }) => {
    // Real responses with the problem counts zeroed, so the sentence is driven
    // by the page's own rule rather than by whatever this stack holds today.
    const patch = async (
      url: string,
      edit: (body: Record<string, unknown>) => void
    ): Promise<void> => {
      await page.route(url, async (route: Route) => {
        const response = await route.fetch();
        const body = (await response.json()) as Record<string, unknown>;
        edit(body);
        await route.fulfill({ response, json: body });
      });
    };
    await patch('**/v1/orders/pipeline-summary**', (body) => {
      body.failed = 0;
      body.dueToday = 0;
    });
    await patch('**/v1/analytics/trust**', (body) => {
      body.connections = [];
    });
    await patch('**/v1/sync/jobs?**', (body) => {
      body.total = 0;
      body.items = [];
    });
    await patch('**/v1/listings/count**', (body) => {
      body.lifecycleCounts = { ...((body.lifecycleCounts as object) ?? {}), Invalid: 0 };
    });

    await gotoWhenAppMounted(page, '/');
    await expect(page.getByText(/Nothing is waiting\.$/)).toBeVisible();
  });
});

test.describe('navigation: mobile drawer', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('slides out before it closes', async ({ page }) => {
    await gotoWhenAppMounted(page, '/orders');
    await page.getByRole('button', { name: 'Open menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Primary navigation (mobile)' });
    await expect(drawer).toBeVisible();

    await drawer.getByRole('button', { name: 'Close menu' }).click();
    await expect(drawer).toHaveAttribute('data-closing', '');
    await expect(drawer).toBeHidden();
    // A closed dialog leaves the accessibility tree, so check the element itself.
    const element = page.locator('dialog.shell-drawer');
    await expect(element).not.toHaveAttribute('open');
    await expect(element).not.toHaveAttribute('data-closing');
  });
});
