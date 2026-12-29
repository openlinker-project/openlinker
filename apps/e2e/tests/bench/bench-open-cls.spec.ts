/**
 * Opening a parcel must not shift the layout (#4361).
 *
 * The order header and a row-count box skeleton render from the queue row at once, so the
 * parcel arriving swaps content into containers of the same size. Measures the
 * Cumulative Layout Shift across the open. Not run locally; CI runs the e2e suite.
 *
 * @module apps/e2e/tests/bench
 */
import { expect, test } from '@playwright/test';

const CLS_BUDGET = 0.05;

test.describe('bench: opening a parcel', () => {
  test('keeps the cumulative layout shift under budget', async ({ page }) => {
    await page.goto('/bench');
    await page.evaluate(() => {
      (window as unknown as { __cls: number }).__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as Array<{
          value: number;
          hadRecentInput: boolean;
        }>) {
          if (!entry.hadRecentInput) (window as unknown as { __cls: number }).__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: false });
    });
    const firstRow = page.getByTestId('bench-work-row').first();
    await firstRow.waitFor();
    await firstRow.click();
    await page.getByTestId('bench-order-header').waitFor();
    await page.waitForTimeout(500);
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls).toBeLessThan(CLS_BUDGET);
  });
});
