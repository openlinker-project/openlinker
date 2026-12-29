/**
 * RMA E7 - the return page after the 22.12 rework (#4624), against the live
 * `olrma` stack with `E2E_RMA=1`:
 *
 * - a refused return shows why it was refused and what the buyer was told;
 * - the "Szczegóły i historia" panel names things, it never shows a raw id;
 * - a return from PrestaShop has a price even when its order's products are
 *   not mapped in OpenLinker (the price comes from the order snapshot).
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

interface ListPage {
  items: Array<{
    id: string;
    origin: string;
    declinedAt: string | null;
    summary: { amount: number | null } | null;
  }>;
}
interface Detail {
  decline?: { reasonCode: string; reason: string | null; comment: string | null } | null;
}

test.describe('RMA E7 return page', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E7 detail: refusal note, no raw ids in the details panel, prices on shop returns', async ({
    page,
    env,
  }, testInfo) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });

    // A refused return with a message for the buyer.
    // Every page of the closed tab: refusals are rare, so they sit far behind newer returns.
    let refused: { id: string; comment: string } | undefined;
    for (let offset = 0; refused === undefined; offset += 100) {
      const closed = await ol.get<ListPage>(`/returns?tab=closed&limit=100&offset=${offset}`);
      for (const item of closed.items.filter((i) => i.declinedAt !== null)) {
        const detail = await ol.get<Detail>(`/returns/${item.id}`);
        if (detail.decline?.comment) {
          refused = { id: item.id, comment: detail.decline.comment };
          break;
        }
      }
      if (closed.items.length < 100) break;
    }
    expect(refused, 'a refused return with a message to the buyer exists').toBeDefined();
    await page.goto(`${env.webUrl}/returns/${refused!.id}`);
    await expect(page.getByText('Wiadomość do kupującego')).toBeVisible();
    await expect(page.getByText(refused!.comment).first()).toBeVisible();

    // The details panel of the same return.
    await page.goto(`${env.webUrl}/returns/${refused!.id}?details=1`);
    const panel = page.locator('.side-panel');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.rv-details')).toBeVisible();
    expect(await panel.innerText()).not.toMatch(UUID);

    // Every return that came from PrestaShop carries a price.
    const psId = await ol.connectionId('prestashop');
    const unpriced: string[] = [];
    for (const tab of ['todo', 'transit', 'closed']) {
      const list = await ol.get<ListPage>(`/returns?tab=${tab}&limit=100&sourceConnectionId=${psId}`);
      for (const item of list.items)
        if (item.origin === 'source_ingested' && (item.summary?.amount ?? null) === null)
          unpriced.push(item.id);
    }
    expect(unpriced).toEqual([]);

    await page.goto(`${env.webUrl}/returns/${refused!.id}`);
    await recordCell(page, testInfo, {
      feature: 'E7-detail',
      platform: 'prestashop',
      status: 'ok',
      note: `refused return ${refused!.id} shows its message to the buyer; its details panel has no raw id; every PrestaShop return from the shop has a price`,
      channelResponse: { refused: refused!.id },
    });
  });
});
