/**
 * Turn packing in OpenLinker off again after a spec that turned it on (#3458)
 *
 * For `afterAll`, so a spec that failed half-way does not leave every later
 * order on a shared stack routed. Hooks do not run the test-scoped
 * `browserAuth` fixture, so this opens its own context and logs in afresh: the
 * saved `.auth/admin.json` cookie is single-use and may already be revoked.
 *
 * @module support
 */
import type { Browser } from '@playwright/test';
import type { E2eEnv } from '../config/env';
import { OmsOnboardingPage } from '../pages/oms-onboarding.page';
import { seedBrowserSession } from './access-control';

export async function stopPackingIfOn(browser: Browser, env: E2eEnv): Promise<void> {
  const context = await browser.newContext({ baseURL: env.webUrl });
  try {
    await seedBrowserSession(context, env, { username: env.adminUser, password: env.adminPass });
    const wizard = new OmsOnboardingPage(await context.newPage());
    await wizard.goto();
    if ((await wizard.state()) !== 'status-on') return;
    await wizard.byTestId('btn-ask-stop').click();
    await wizard.byTestId('btn-stop-now').click();
    await wizard.expectState('status-off');
  } finally {
    await context.close();
  }
}
