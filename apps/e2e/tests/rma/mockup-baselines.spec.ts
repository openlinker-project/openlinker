/**
 * RMA v2 mockup baselines (#4624)
 *
 * One screenshot per mockup state, in light and dark, at desktop and phone
 * width. These are the reference images the pixel-parity spec measures the
 * live app against, attached to the report so a reviewer sees the target.
 *
 * @module tests/rma
 */
import { test, expect } from '@playwright/test';
import { RMA_STATES } from '../../src/support/rma-v2-states';
import { RmaV2MockupPage, RMA_MOCKUP_ROOT } from '../../src/pages/rma-v2-mockup.page';
import { serveDirectory, type StaticServer } from '../../src/support/static-server';
import { distinctColours } from '../../src/support/pixel-diff';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const;

// The mockup needs no OpenLinker session.
test.use({ storageState: { cookies: [], origins: [] } });

let server: StaticServer;
test.beforeAll(async () => {
  server = await serveDirectory(RMA_MOCKUP_ROOT);
});
test.afterAll(async () => {
  await server.close();
});

for (const viewport of VIEWPORTS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`should render every mockup state when shown at ${viewport.name} in ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const mockup = new RmaV2MockupPage(page, server.url);
      for (const state of RMA_STATES) {
        await mockup.gotoState(state.id, theme);
        const shot = await mockup.region().screenshot({ animations: 'disabled' });
        expect(distinctColours(shot), `${state.id} renders a blank region`).toBeGreaterThan(8);
        await testInfo.attach(`${state.id}--${viewport.name}--${theme}`, {
          body: shot,
          contentType: 'image/png',
        });
      }
    });
  }
}
