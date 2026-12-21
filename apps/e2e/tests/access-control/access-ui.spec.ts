/**
 * Access control: UI reflection
 *
 * Asserts the FE reflects the caller's permissions, not just the backend:
 *   - Admin session: the `Administration` and `AI` nav groups are present.
 *   - Viewer session: those groups are HIDDEN in normal mode, or rendered
 *     DISABLED + locked in demo mode (branching on `GET /system/config`).
 *   - Direct navigation to `/users` as a viewer RENDERS the page and surfaces
 *     the API 403 as an access-denied state with no Retry — the URL stays on
 *     `/users` (no redirect to /login), proving there is no client-side role
 *     route guard for a viewer. (A bench-only packer IS redirected, to
 *     `/bench`, since #3096 — that is a shell decision, not a role guard.)
 *
 * The admin case uses the shared admin session (storageState + browserAuth).
 * The viewer case builds a fresh browser context and seeds a viewer session so
 * the admin storageState never leaks in; it skips-with-annotation when a viewer
 * can't be provisioned.
 *
 * @module tests/access-control
 */
import { test, expect } from '../../src/fixtures/test';
import {
  provisionViewer,
  seedBrowserSession,
  sweepProvisionedAccounts,
} from '../../src/support/access-control';

const ADMIN_NAV_LOCK_TITLE = 'Requires an administrator role.';

test.describe('access-control: UI reflection', () => {
  // `provisionViewer` mints a real account per call - delete it on the way out.
  test.afterAll(async ({ api }) => {
    await sweepProvisionedAccounts(api);
  });

  test('admin sees the admin areas under Administration > Settings', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Primary', exact: true });
    await expect(nav.getByText('Administration', { exact: true })).toBeVisible();
    // Since #4551 the admin areas sit in the Settings submenu.
    await nav.getByRole('button', { name: 'Expand: Settings' }).click();
    await expect(nav.getByRole('link', { name: 'Users', exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Prompt templates', exact: true })).toBeVisible();
  });

  test('viewer nav reflects the mode and /users renders a 403 error state', async ({
    api,
    env,
    browser,
  }, testInfo) => {
    const config = await api.system.config();
    const viewer = await provisionViewer(env, api);
    test.skip(
      !viewer,
      'no viewer available — registration disabled/rate-limited, or the demo signup is ' +
        'awaiting email confirmation (#1624). Set E2E_VIEWER_USER/E2E_VIEWER_PASS to a ' +
        'pre-seeded active viewer to run this case.',
    );
    testInfo.annotations.push({
      type: 'access-control',
      description: `viewer ${viewer!.creds.username}, demoMode=${config.demoMode}`,
    });

    const context = await browser.newContext({ baseURL: env.webUrl });
    try {
      // A fresh context has been OBSERVED (mechanism unexplained - see the long
      // note in `demo-mode.spec.ts`) to already carry the admin context's
      // `ol_refresh`/`ol_csrf` cookies. This site is only ACCIDENTALLY safe
      // today because `seedBrowserSession` overwrites the jar right after; on a
      // stack with `OL_COOKIE_DOMAIN` set the viewer's Domain cookie does NOT
      // replace a leaked host-only copy of the same name, so the browser sends
      // both and the admin session can win - the RFC 6265 duplicate-cookie
      // hazard `auth.cookies.ts` documents from #748. That would silently turn
      // this whole viewer case into a second admin run.
      await context.clearCookies();
      await seedBrowserSession(context, env, viewer!.creds);
      const page = await context.newPage();
      await page.goto('/');

      const nav = page.getByRole('navigation', { name: 'Primary', exact: true });
      await expect(nav).toBeVisible();

      if (config.demoMode) {
        // Demo: admin areas are visible but disabled + locked (discoverability).
        await nav.getByRole('button', { name: 'Expand: Settings' }).click();
        const lockedUsers = nav.locator('.shell-nav__link--disabled', { hasText: 'Users' });
        await expect(lockedUsers).toBeVisible();
        await expect(lockedUsers).toHaveAttribute('title', ADMIN_NAV_LOCK_TITLE);
      } else {
        // Normal: admin areas are filtered out entirely for a non-admin, so
        // Settings is a plain link with no submenu to open.
        await expect(nav.getByRole('button', { name: 'Expand: Settings' })).toHaveCount(0);
        await expect(nav.getByRole('link', { name: 'Users', exact: true })).toHaveCount(0);
      }

      // Direct nav to an admin route: the page renders and surfaces the API 403
      // as an access-denied state with no Retry (#3096) — no client-side
      // redirect to /login.
      await page.goto('/users');
      await expect(page).toHaveURL(/\/users(?:[/?#]|$)/);
      await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'User management is for administrators' })
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
