/**
 * RMA v2: the live returns screens against the mockup, pixel for pixel (#4624)
 *
 * For every state in `RMA_STATES` that its phase has built, the live app is
 * driven to the state (`open`, usually with the reads stubbed to the mockup's
 * own sample data so the stack is not written) and its page body is compared
 * with the same region of the repo-committed mockup, in light and dark, at
 * desktop and phone width. The budget is 1% of differing pixels; a failure
 * attaches the live image, the mockup image and the diff.
 *
 * A state whose screen is not built yet is skipped with the phase that builds
 * it, so the report always shows how much of the mockup is still open.
 *
 * @module tests/rma
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '../../src/fixtures/test';
import { RMA_COMPARE_REGION, RMA_MOCKUP_NOW, RMA_STATES } from '../../src/support/rma-v2-states';
import { RmaV2MockupPage, RMA_MOCKUP_ROOT } from '../../src/pages/rma-v2-mockup.page';
import { serveDirectory, type StaticServer } from '../../src/support/static-server';
import { diffPng, distinctColours } from '../../src/support/pixel-diff';
import { RMA_RUN_DIR } from '../../src/support/rma-matrix';

const BUDGET = 0.01;

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const;

let server: StaticServer;
test.beforeAll(async () => {
  server = await serveDirectory(RMA_MOCKUP_ROOT);
});
test.afterAll(async () => {
  await server.close();
});

test.use({ timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });

for (const state of RMA_STATES) {
  for (const viewport of VIEWPORTS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${state.id} matches the mockup at ${viewport.name} in ${theme} @${state.phase}`, async ({
        page,
      }, testInfo) => {
        test.skip(state.open === undefined, `the ${state.id} screen is built in ${state.phase}`);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.clock.setFixedTime(new Date(RMA_MOCKUP_NOW));
        await page.addInitScript((t) => {
          window.localStorage.setItem('openlinker.locale', 'pl');
          window.localStorage.setItem('openlinker.theme', t);
        }, theme);

        await state.open?.(page);
        await page.evaluate(() => document.fonts.ready);
        const live = await page.locator(RMA_COMPARE_REGION).first().screenshot({ animations: 'disabled' });

        const mockupTab = await page.context().newPage();
        await mockupTab.setViewportSize({ width: viewport.width, height: viewport.height });
        const mockup = new RmaV2MockupPage(mockupTab, server.url);
        await mockup.gotoState(state.id, theme);
        const reference = await mockup.region().screenshot({ animations: 'disabled' });
        await mockupTab.close();

        expect(distinctColours(live), 'the live region is blank').toBeGreaterThan(8);
        const { ratio, image } = diffPng(live, reference);
        const name = `${state.id}--${viewport.name}--${theme}`;
        // Kept beside the e2e matrix, so the plan tab can show each pair and its number.
        const parityDir = resolve(RMA_RUN_DIR, 'parity');
        mkdirSync(parityDir, { recursive: true });
        appendFileSync(
          resolve(RMA_RUN_DIR, 'parity.jsonl'),
          `${JSON.stringify({ state: state.id, viewport: viewport.name, theme, ratio, at: new Date().toISOString() })}\n`,
        );
        for (const [kind, body] of [['live', live], ['mockup', reference], ['diff', image]] as const) {
          const path = resolve(parityDir, `${name}-${kind}.png`);
          writeFileSync(path, body);
          await testInfo.attach(kind === 'diff' ? `${name} - diff ${(ratio * 100).toFixed(2)}%` : `${name} - ${kind}`, {
            path,
            contentType: 'image/png',
          });
        }
        expect(ratio, `differing pixels in ${name}`).toBeLessThanOrEqual(BUDGET);
      });
    }
  }
}
