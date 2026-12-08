/**
 * Sales documents: a connection may issue both document kinds (#3195)
 *
 * `documentKind: 'both'` is a connection-role config sentinel: a connection
 * with BOTH `Invoicing` and `Fiscalization` enabled may be told it issues
 * either kind. Since round 11 (#4437) the Connections page shows both kinds as
 * plain labels, and such a connection is offered in a country's last row
 * under each kind, since a routing decision always names exactly one.
 *
 * FIXTURE: `seedDualRoleConnection` (`dual-role-connection-seed.ts`) writes
 * ONE connection with both capabilities enabled and NO role set yet - this
 * spec's own first test is what drives the role through the UI. Reuses
 * `seedSalesDocumentMarketOrders`'s FI market (unconfigured, always
 * detected) as the country whose last row is checked.
 *
 * @module tests/sales-documents
 */
import { test, expect } from '../../src/fixtures/test';
import {
  seedSalesDocumentMarketOrders,
  MARKET_SEED_COUNTRIES,
} from '../../src/support/sales-document-market-seed';
import {
  seedDualRoleConnection,
  DUAL_ROLE_CONNECTION_NAME,
} from '../../src/support/dual-role-connection-seed';

const COUNTRY = MARKET_SEED_COUNTRIES.unconfigured; // 'FI'

test.describe('sales documents: dual-role connection ("Both")', () => {
  test.beforeAll(async () => {
    await seedSalesDocumentMarketOrders();
    await seedDualRoleConnection();
  });

  test('a connection with both capabilities shows both kinds it can issue in Connections', async ({
    page,
  }) => {
    // The round-11 mockup (#4437) draws what a connection issues as plain labels from its
    // capabilities; the kind is chosen per rule and per last row, not ticked here.
    await page.goto('/settings/sales-documents/connections');
    const row = page.locator('.sd-pconn', { hasText: DUAL_ROLE_CONNECTION_NAME });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row.locator('.sd-pconn__docs')).toContainText('Receipt');
    await expect(row.locator('.sd-pconn__docs')).toContainText('Invoice');
    await expect(row.getByRole('checkbox')).toHaveCount(0);
  });

  test('a "Both" connection is offered in a country\'s last row once per concrete kind', async ({
    page,
  }) => {
    // The last row (round 11's "If no rule matched") names a kind first, then who issues it.
    await page.goto(`/settings/sales-documents?country=${COUNTRY}&lastRow=1`);
    const lastRow = page.locator('#sd-fallback');
    await expect(lastRow).toHaveClass(/is-open/, { timeout: 30_000 });
    await lastRow.getByRole('radio', { name: 'Document', exact: true }).click();

    for (const [kind, group] of [
      ['Invoice', 'Who issues the invoice'],
      ['Receipt', 'Who issues the receipt'],
    ] as const) {
      await lastRow.getByRole('radio', { name: kind, exact: true }).click();
      const search = lastRow.getByRole('textbox', { name: 'Search issuers' });
      if (await search.isVisible()) await search.fill(DUAL_ROLE_CONNECTION_NAME);
      await expect(
        lastRow.getByRole('radiogroup', { name: group }).getByRole('radio', { name: DUAL_ROLE_CONNECTION_NAME }),
      ).toBeVisible();
    }
    await lastRow.getByRole('button', { name: 'Cancel' }).click();
  });
});
