/**
 * RMA E7 - rules and the reasons report (#4624)
 *
 * The rules dialog lists the automation rules on the return events and switches
 * one off and back on through the automation engine; the reasons report reads
 * the live returns and the units sold. Runs against the `olrma` stack with
 * `E2E_RMA=1`.
 *
 * @module apps/e2e/tests/rma
 */
import { expect, test } from '../../src/fixtures/test';
import { recordCell } from '../../src/support/rma-matrix';
import { rmaOl } from '../../src/support/rma-ol';

interface Rule {
  id: string;
  name: string;
  isActive: boolean;
}

test.describe('RMA E7 rules and report', () => {
  test.skip(process.env.E2E_RMA !== '1', 'RMA e2e runs only against the olrma stack');

  test('E7 rules: a return rule is switched off and on from the returns list', async ({
    page,
    env,
  }, testInfo) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const rules = await ol.get<Rule[]>('/automations?trigger=return.received');
    test.skip(rules.length === 0, 'no automation rule on return.received');
    const [rule] = rules;
    if (!rule) return;

    const toggle = async (): Promise<void> => {
      await page.goto(`${env.webUrl}/returns`);
      await page.getByRole('button', { name: 'Reguły' }).click();
      const dialog = page.getByRole('dialog', { name: 'Reguły' });
      await dialog.getByRole('switch').first().click();
      await dialog.getByRole('button', { name: 'Zapisz' }).click();
      await expect(dialog).toBeHidden();
    };
    await toggle();
    const off = (await ol.get<Rule[]>('/automations?trigger=return.received')).find(
      (r) => r.id === rule.id
    );
    expect(off?.isActive).toBe(!rule.isActive);
    await toggle();
    const back = (await ol.get<Rule[]>('/automations?trigger=return.received')).find(
      (r) => r.id === rule.id
    );
    expect(back?.isActive).toBe(rule.isActive);

    await recordCell(page, testInfo, {
      feature: 'E7-rules',
      platform: 'shopify',
      status: 'ok',
      note: `rule "${rule.name}" switched ${rule.isActive ? 'off' : 'on'} and back from the returns rules dialog`,
      channelResponse: { rule: rule.id },
    });
  });

  test('E7 report: reasons, most returned products and times from the live returns', async ({
    page,
    env,
  }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('openlinker.locale', 'pl'));
    const ol = rmaOl(page.context().request, env.apiUrl, {
      user: env.adminUser,
      pass: env.adminPass,
    });
    const report = await ol.get<{
      returnCount: number;
      byReason: Array<{ share: number }>;
      topProducts: unknown[];
      returnRate: number | null;
    }>('/returns/report?days=90');
    expect(report.returnCount).toBeGreaterThan(0);
    expect(Math.round(report.byReason.reduce((a, r) => a + r.share, 0))).toBe(100);

    await page.goto(`${env.webUrl}/returns`);
    await page.getByRole('link', { name: 'Raport powodów' }).click();
    await expect(page.getByRole('heading', { name: 'Raport powodów' })).toBeVisible();
    await page.getByRole('radio', { name: '90 dni' }).click({ force: true });
    await expect(page.locator('.rv-bars li').first()).toBeVisible();
    await expect(page.locator('.rv-top li').first()).toBeVisible();

    await recordCell(page, testInfo, {
      feature: 'E7-report',
      platform: 'shopify',
      status: 'ok',
      note: `90 days: ${report.returnCount} returns, ${report.byReason.length} reason(s), ${report.topProducts.length} top product(s), return rate ${report.returnRate ?? 'n/a'}%`,
      channelResponse: report,
    });
  });
});
