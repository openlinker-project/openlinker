/**
 * Evidence matrix for #4624: one cell per (feature, platform)
 *
 * Each platform spec in `tests/rma/` records the cells it proves. A cell is
 * evidence only with a screenshot of OpenLinker and the channel's own answer,
 * or `n/a` with the reason the channel cannot support it. Cells are appended
 * to `local-e2e-runs/rma/matrix.jsonl` (gitignored); the last record per cell
 * wins, so re-running one spec updates only its cells.
 * `scripts/rma-matrix-report.mjs` renders the file.
 *
 * @module support
 */
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, TestInfo } from '@playwright/test';

export const RMA_PLATFORMS = ['allegro', 'shopify', 'prestashop', 'woocommerce', 'shoper', 'erli', 'amazon'] as const;
export type RmaPlatform = (typeof RMA_PLATFORMS)[number];

export type RmaCellStatus = 'ok' | 'n/a';

export interface RmaCell {
  /** Feature code from the epic, e.g. `A1`, `E1`, `F5`. */
  readonly feature: string;
  readonly platform: RmaPlatform;
  readonly status: RmaCellStatus;
  /** What was proven, or why the channel cannot support it. */
  readonly note: string;
  /** The channel's own answer (API response body, trimmed), when there is one. */
  readonly channelResponse?: unknown;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const RMA_RUN_DIR = resolve(HERE, '../../local-e2e-runs/rma');

/** Screenshot the live page, attach it, and append the cell to the matrix file. */
export async function recordCell(page: Page | null, testInfo: TestInfo, cell: RmaCell): Promise<void> {
  await mkdir(resolve(RMA_RUN_DIR, 'shots'), { recursive: true });
  let shot: string | null = null;
  if (page !== null) {
    // Evidence of a loading screen proves nothing: wait for the page to settle first.
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page
      .getByText(/Przygotowywanie obszaru roboczego|Ładowanie aplikacji|Preparing workspace|Loading application shell/)
      .first()
      .waitFor({ state: 'hidden', timeout: 30_000 })
      .catch(() => undefined);
    await page.locator('[aria-busy="true"]').first().waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
    shot = resolve(RMA_RUN_DIR, 'shots', `${cell.feature}-${cell.platform}.png`);
    await page.screenshot({ path: shot, fullPage: true, animations: 'disabled' });
    await testInfo.attach(`${cell.feature} ${cell.platform}`, { path: shot, contentType: 'image/png' });
  }
  const record = { ...cell, shot, test: testInfo.titlePath.join(' > '), at: new Date().toISOString() };
  await appendFile(resolve(RMA_RUN_DIR, 'matrix.jsonl'), `${JSON.stringify(record)}\n`);
}
