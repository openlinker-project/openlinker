/**
 * Sales documents: a connection may issue both document kinds (#3195)
 *
 * `documentKind: 'both'` is a connection-role config sentinel: a connection
 * with BOTH `Invoicing` and `Fiscalization` enabled may be told it issues
 * either kind. Since round 11 (#4437) that is two ticked boxes on the
 * Connections page, and such a connection is offered in a country's last row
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

  test('a connection with both capabilities offers, and persists, both kinds in Connections', async ({
    page,
  }) => {
    // Round 11 (#4437) moved what a connection issues onto the Connections page: one checkbox per
    // kind the connection's capabilities allow. Both ticked is the `'both'` role (#3195).
    await page.goto('/settings/sales-documents/connections');
    const kinds = page.getByRole('group', { name: `What ${DUAL_ROLE_CONNECTION_NAME} issues` });
    await expect(kinds).toBeVisible({ timeout: 30_000 });
    // The dual-role vocabulary: a box per concrete kind, never the single-capability set.
    await expect(kinds.getByRole('checkbox')).toHaveCount(2);

    // The input sits under its kind chip, so the click goes to the pill label it belongs to.
    for (const pill of await kinds.locator('label').all()) {
      const box = pill.getByRole('checkbox');
      if (!(await box.isChecked())) {
        await expect(box).toBeEnabled();
        await pill.click();
        await expect(box).toBeChecked();
      }
    }

    // Persisted, not merely local React state - reload and re-read.
    await page.reload();
    const reloaded = page.getByRole('group', { name: `What ${DUAL_ROLE_CONNECTION_NAME} issues` });
    await expect(reloaded.getByRole('checkbox')).toHaveCount(2);
    for (const box of await reloaded.getByRole('checkbox').all()) {
      await expect(box).toBeChecked();
    }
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
