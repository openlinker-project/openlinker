/**
 * RMA v2 mockup page object (#4624)
 *
 * Opens one state of the repo-committed mockup bundle
 * (`docs/plans/mockups/returns-rma-v2/`), never the Claude artifact
 * (`docs/frontend-architecture.md` § UX Mockups). The bundle renders inside
 * the real app shell and loads root-relative assets, so it is served over
 * HTTP by `serveDirectory`. `chrome=0` removes the mockup's state panel and
 * `marks=0` hides the numbered change pins, leaving only what the app renders.
 *
 * @module pages
 */
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { RMA_COMPARE_REGION } from '../support/rma-v2-states';

const HERE = dirname(fileURLToPath(import.meta.url));
export const RMA_MOCKUP_ROOT = resolve(HERE, '../../../../docs/plans/mockups/returns-rma-v2');

export type RmaTheme = 'light' | 'dark';

export class RmaV2MockupPage {
  constructor(
    private readonly page: Page,
    private readonly baseUrl: string,
  ) {}

  async gotoState(state: string, theme: RmaTheme): Promise<void> {
    await this.page.goto(
      `${this.baseUrl}/index.html?state=${state}&theme=${theme}&panel=0&marks=0&chrome=0#po-zmianie`,
    );
    await expect(this.page.locator('[data-mk-state]')).toHaveAttribute('data-mk-state', state);
    // The list is the app's real component on the mockup's fake reads: let them land, except where the
    // state IS the loader.
    if (state !== 'list-loading') {
      await expect(this.page.locator('.data-table-skeleton')).toHaveCount(0);
    }
    if (state === 'list-selected') {
      await expect(this.page.locator('main input[type="checkbox"]:checked')).toHaveCount(2);
    }
    await this.page.evaluate(() => document.fonts.ready);
    await this.page.waitForTimeout(500);
  }

  region(): Locator {
    return this.page.locator(RMA_COMPARE_REGION).first();
  }
}
