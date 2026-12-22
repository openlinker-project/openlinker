/**
 * RMA E7 - the returns list (#4624)
 *
 * The list from the mockup against the live stack: the four tabs partition the
 * returns, a buyer's name finds their returns through their orders, a tab
 * narrows the rows, and the ticked rows download as CSV. Runs against the
 * `olrma` stack with `E2E_RMA=1`.
 *
 * @module apps/e2e/tests/rma
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';

const BUYER = process.env.E2E_RMA_LIST_BUYER ?? 'Testowa';

test.describe('RMA E7 returns list', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E7 list: tabs partition the returns, search finds a buyer, CSV exports the ticked rows', async ({
    page,
    env,
  }, testInfo) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });

    const all = await ol.get<{ total: number; tabCounts: Record<string, number> }>(
      '/returns?limit=1'
    );
    const sum = Object.values(all.tabCounts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(all.total);

    await page.goto(`${env.webUrl}/returns`);
    await expect(page.getByRole('heading', { name: 'Zwroty i reklamacje' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Do zrobienia/ })).toContainText(
      String(all.tabCounts.todo)
    );

    await page.getByRole('searchbox', { name: 'Szukaj zwrotu' }).fill(BUYER);
    await expect(page.locator('.rv-row').first()).toContainText(BUYER, { timeout: 15_000 });
    const found = await page.locator('.rv-row').count();
    for (let i = 0; i < found; i += 1)
      await expect(page.locator('.rv-row').nth(i)).toContainText(BUYER);

    await page.locator('.rv-row').first().getByRole('checkbox').check();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Eksport CSV' }).click();
    const csv = await readFile((await (await download).path()) as string, 'utf8');
    expect(csv).toContain('Numer,Produkt,Klient,Kanał,Co zrobić,Kwota,Waluta,Termin');
    expect(csv).toContain(BUYER);

    await page.getByRole('button', { name: 'Odznacz' }).click();
    await page.getByRole('searchbox', { name: 'Szukaj zwrotu' }).fill('');
    await page.getByRole('button', { name: /W drodze/ }).click();
    await expect(page).toHaveURL(/tab=transit/);
    if (all.tabCounts.transit > 0) {
      await expect(page.locator('.rv-row').first()).toContainText('Czeka na paczkę');
    }

    await recordCell(page, testInfo, {
      feature: 'E7-list',
      platform: 'shopify',
      status: 'ok',
      note: `tabs ${JSON.stringify(all.tabCounts)} sum to ${all.total}; "${BUYER}" found ${found} return(s) through their orders; CSV of the ticked row downloaded`,
      channelResponse: { tabCounts: all.tabCounts, total: all.total, found },
    });
  });
});
