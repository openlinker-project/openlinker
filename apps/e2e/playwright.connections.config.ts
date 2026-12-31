/**
 * The sales spaces page on `/connections` (#4682).
 *
 * A config of its own because it needs no stack: it starts the web app itself
 * and every API answer comes from `src/support/connections-stub.ts`. Runs from a
 * clean checkout with `pnpm --filter @openlinker/e2e test:e2e:connections`.
 * Local only, not wired into CI. `MOCKUP=1` runs the comparison with the approved
 * mockup instead, which is a tool to look at and not a suite to keep green.
 */
import { defineConfig } from '@playwright/test';
import { STUB_API, WEB } from './src/support/connections-stub';

export default defineConfig({
  testDir: './tests/connections',
  testMatch: process.env.MOCKUP ? '**/*.manual.ts' : '**/*.spec.ts',
  outputDir: './test-results/connections',
  fullyParallel: true,
  workers: 2,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { baseURL: WEB, actionTimeout: 10_000, locale: 'pl-PL', timezoneId: 'Europe/Warsaw' },
  projects: [{ name: 'connections' }],
  webServer: {
    command: `pnpm --filter @openlinker/web exec vite --port ${new URL(WEB).port} --strictPort`,
    env: { VITE_API_BASE_URL: STUB_API, NODE_ENV: 'development' },
    url: WEB,
    reuseExistingServer: true,
    timeout: 90_000,
  },
});
