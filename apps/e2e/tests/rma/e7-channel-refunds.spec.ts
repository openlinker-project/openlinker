/**
 * RMA E7 - refunds made in the channel reach the return (#4624, #3449)
 *
 * The refunds were made outside OpenLinker on 22.12.2026: in the Shopify admin
 * (Admin API `refundCreate` on order #1182, line item named), as a PrestaShop
 * credit slip (`OrderSlip::create` on order 8, order detail 10), and by Allegro
 * itself (customer returns that reached FINISHED / COMMISSION_REFUNDED and one
 * REJECTED). OpenLinker read them on its own order and return sync. This spec
 * checks what the return pages now say. Runs against `olrma` with `E2E_RMA=1`.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';

interface ReturnRead {
  rawStatus?: string;
  lines: Array<{ moneyState: string }>;
}

const CASES = [
  {
    platform: 'shopify',
    returnId: 'ol_return_16e7818d7ace428ea7858bd171ce6ad5',
    want: 'refunded',
    how: 'refund made in the Shopify admin, one line item named',
  },
  {
    platform: 'prestashop',
    returnId: 'ol_return_a42ab084aeec4dcaa77e89907875fc1b',
    want: 'refunded',
    how: 'credit slip on the PrestaShop order; the OpenLinker attempt (triggered) is answered by it',
  },
  {
    platform: 'allegro',
    returnId: 'ol_return_ac054f9ee24d4494940c87f3ea0883d9',
    want: 'refunded',
    how: 'Allegro reports the return finished (now COMMISSION_REFUNDED)',
  },
  {
    platform: 'allegro',
    returnId: 'ol_return_14d0bcfb9d1e420ab41654b02c02a1dc',
    want: 'denied',
    how: 'Allegro reports the refund REJECTED',
  },
] as const;

test.describe('RMA E7 channel refunds', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  for (const c of CASES) {
    test(`E7 channel refund on ${c.platform}: ${c.want}`, async ({ page, env }, testInfo) => {
      await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
      const ol = rmaOl(page.context().request, env.apiUrl, {
        user: env.adminUser,
        pass: env.adminPass,
      });
      const ret = await ol.get<ReturnRead>(`/returns/${c.returnId}`);
      expect(ret.lines.every((l) => l.moneyState === c.want)).toBe(true);

      await page.goto(`${env.webUrl}/returns/${c.returnId}`);
      await expect(page.locator('main')).toBeVisible();

      await recordCell(page, testInfo, {
        feature: c.want === 'refunded' ? 'E7-channel-refund' : 'E7-channel-refusal',
        platform: c.platform,
        status: 'ok',
        note: `${c.how}; read by the order/return sync, every line ${c.want}`,
        channelResponse: { returnId: c.returnId, rawStatus: ret.rawStatus ?? null },
      });
    });
  }
});
