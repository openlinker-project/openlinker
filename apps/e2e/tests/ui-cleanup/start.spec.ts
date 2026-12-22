/**
 * UI cleanup: the Start page (15.12 brainstorm)
 *
 * Connections and sync lists only what is broken, each row behind a red cross
 * whose popover says why, and the card is absent when nothing is broken. A
 * fresh install (no live connections) leads with "Not sure where to start?".
 * The Sales, Catalogue and Automations tiles are gone and a Help card with
 * three guides sits at the bottom. Start uses the full page width.
 *
 * READ-ONLY: connection states are patched responses.
 *
 * @module tests/ui-cleanup
 */
import type { Locator, Page, Route } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { gotoWhenAppMounted } from '../../src/support/navigation';

type Conn = { id: string; name: string; status: string; [k: string]: unknown };

/** Patch the connections list the page reads, keeping the real body shape. */
async function patchConnections(page: Page, edit: (rows: Conn[]) => Conn[]): Promise<void> {
  await page.route('**/v1/connections**', async (route: Route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET' || !/\/v1\/connections\/?$/.test(url.pathname)) return route.continue();
    try {
      const res = await route.fetch();
      const body = (await res.json()) as unknown;
      const list = Array.isArray(body) ? (body as Conn[]) : ((body as { items: Conn[] }).items ?? []);
      const next = edit(list);
      await route.fulfill({ response: res, json: Array.isArray(body) ? next : { ...(body as object), items: next, total: next.length } });
    } catch {
      // The page closed while the response was in flight; nothing left to patch.
    }
  });
}

/** Patch the dead-jobs read so the jobs row is under the test's control. */
async function noDeadJobs(page: Page): Promise<void> {
  await page.route('**/v1/sync/jobs**', async (route: Route) => {
    if (!route.request().url().includes('status=dead')) return route.continue();
    try {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...body, items: [], total: 0 } });
    } catch {
      // The page closed while the response was in flight; nothing left to patch.
    }
  });
}

const connectionsCard = (page: Page): Locator => page.getByRole('region', { name: 'Connections and sync', exact: true });

test.describe('ui cleanup: Start', () => {
  test('a broken connection is the only row, behind a red cross with a reason', async ({ page }) => {
    await noDeadJobs(page);
    await patchConnections(page, (rows) =>
      rows.map((c, i) => (i === 0 ? { ...c, status: 'needs_reauth' } : { ...c, status: c.status === 'archived' ? 'archived' : 'active' }))
    );
    await gotoWhenAppMounted(page, '/');
    const card = connectionsCard(page);
    await expect(card).toBeVisible();
    await expect(card.locator('.start-bad')).toHaveCount(1);
    await expect(card).not.toContainText('Working');
    await card.locator('.start-bad').first().hover();
    await expect(page.getByText(/: needs signing in$/)).toBeVisible();
    await expect(page.getByText('The platform rejects the sign-in details')).toBeVisible();
  });

  test('nothing broken means no connections card at all', async ({ page }) => {
    await noDeadJobs(page);
    await patchConnections(page, (rows) => rows.map((c) => ({ ...c, status: c.status === 'archived' ? 'archived' : 'active' })));
    await gotoWhenAppMounted(page, '/');
    await expect(page.getByRole('region', { name: "Today's orders" })).toBeVisible();
    await expect(connectionsCard(page)).toHaveCount(0);
  });

  test('a fresh install leads with four first steps and keeps the rest of Start', async ({ page }) => {
    await noDeadJobs(page);
    await patchConnections(page, () => []);
    await gotoWhenAppMounted(page, '/');
    const steps = page.getByRole('region', { name: 'Not sure where to start?' });
    await expect(steps).toBeVisible();
    await expect(steps).toContainText('Four steps, after which the first order comes in on its own.');
    await expect(steps.getByRole('listitem')).toHaveCount(4);
    await expect(steps).not.toContainText('Create an account');
    await expect(page.getByRole('region', { name: "Today's orders" })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Help', exact: true })).toBeVisible();
  });

  test('the Help card shows three guides and links to all help', async ({ page }) => {
    await gotoWhenAppMounted(page, '/');
    const help = page.getByRole('region', { name: 'Help', exact: true });
    await expect(help.locator('[data-testid^="start-help-"]')).toHaveCount(3);
    await expect(help.getByRole('link', { name: 'All help' })).toHaveAttribute('href', /\/help$/);
  });

  test('Start fills the page width like every other page', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await gotoWhenAppMounted(page, '/');
    const orders = page.getByRole('region', { name: "Today's orders" });
    await expect(orders).toBeVisible();
    const box = await orders.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(1300);
  });
});
