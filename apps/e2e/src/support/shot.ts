/**
 * Named screenshots for the ksef-legal suite.
 *
 * Every state a reviewer should see is saved under
 * `screenshots/ksef-legal/<area>/<nn>-<state>.png` (gitignored, and outside
 * `test-results/`, which Playwright empties at the start of every run - the
 * suite runs one spec at a time, so shots from earlier specs must survive)
 * and attached to the HTML report.
 *
 * @module support
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';

const SCREENSHOTS = join(process.cwd(), 'screenshots');

/**
 * `folder` names the suite's directory under `screenshots/`; it defaults to
 * `ksef-legal`, the suite this helper was written for, so its callers are
 * unchanged. `fullPage: false` keeps what the operator sees at once, which a
 * page with a dialog, a side panel or a fixed bar needs.
 */
export async function shot(
  target: Page | Locator,
  testInfo: TestInfo,
  name: string,
  folder = 'ksef-legal',
  fullPage = true
): Promise<string> {
  const path = join(SCREENSHOTS, folder, `${name}.png`);
  mkdirSync(dirname(path), { recursive: true });
  if ('goto' in target) {
    await target.screenshot({ path, fullPage, animations: 'disabled' });
  } else {
    await target.screenshot({ path, animations: 'disabled' });
  }
  await testInfo.attach(name, { path, contentType: 'image/png' });
  return path;
}
