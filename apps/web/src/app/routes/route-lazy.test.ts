/**
 * Route lazy contract test
 *
 * Iterates every route registered with the host (core children of `rootRoute`,
 * guest routes at the top level, plus every plugin's contributed routes) and
 * asserts that each one with a `lazy` field resolves to a `Component` or
 * `element`. Parameterized so a copy-paste regression in any single file
 * fails this test — the previous two-fixture form covered 2 of ~33 conversions.
 *
 * @module app/routes
 * @see docs/plans/implementation-plan-fe-lazy-route-registration.md
 */
import type { RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { plugins } from '../../plugins';
import { guestRoutes, standaloneRoutes } from '../router';
import { buildCoreChildren } from './root.route';

/**
 * Walk the route tree depth-first and collect every node that defines a
 * `lazy` resolver. We can't just iterate top-level arrays because several
 * authenticated routes group children with their own page elements
 * (orders → list / failed / detail, customers → list / detail, …).
 */
function collectLazyRoutes(routes: RouteObject[]): RouteObject[] {
  const out: RouteObject[] = [];
  for (const route of routes) {
    if (typeof route.lazy === 'function') {
      out.push(route);
    }
    if (route.children && route.children.length > 0) {
      out.push(...collectLazyRoutes(route.children));
    }
  }
  return out;
}

const lazyRoutes = collectLazyRoutes([
  // Flag ON (#3634): the contract covers every route the build can register,
  // including the OMS routing pages the default build withholds.
  ...buildCoreChildren(true, true),
  ...guestRoutes,
  // #2413: `/bench` renders outside `AuthenticatedAppLayout` (its idle lock
  // clears the session, which that layout answers with a redirect), so it is
  // in neither of the two arrays above. Collected explicitly rather than left
  // uncovered. `/consent` rides along and is eager, so it adds nothing here.
  ...standaloneRoutes,
  ...plugins.flatMap((plugin) => plugin.build?.routes ?? []),
]);

/**
 * Expected count of lazy-loaded route nodes after walking the entire tree.
 *
 * **Bump this when intentionally adding or removing a lazy route.** The exact
 * equality is deliberate: a `>= N` lower bound would silently miss a single
 * route reverted to eager `element:` form, which is exactly the regression
 * the parameterized test below is meant to catch.
 *
 * Today's breakdown (64 total = 47 authenticated + 4 guest + 1 standalone +
 * 12 plugin — the arithmetic below previously didn't sum to the constant
 * because `/bench` was described inline as part of the 47 while actually
 * living in the separate `standaloneRoutes` array; it now gets its own
 * bucket):
 *   - 47 authenticated children (under `coreChildren`, counting per-children-node
 *     because grouped routes like orders/customers expose multiple
 *     lazy nodes — includes `/dev/ui` design-system page (#775), `/shipments` (#770),
 *     `/users` user-management page (#1125), `/invoices/:invoiceId` detail (#1240),
 *     `/` rendering `AnalyticsPage` (#1986, #2740), `/insights` renamed from
 *     `/dashboard` (#2740), `/settings/mcp-tokens` MCP token management
 *     (#1486/#1932), `/settings/sales-documents` (#2159), `/orders/dispatch-risk`
 *     (#2306), the two returns routes `/returns` (#2335) + `/returns/:returnId`
 *     (#2336), `/settings/who-decides` (#2354),
 *     `/settings/inventory-locations` (#3064), `/settings/sourcing-rules` (#3060),
 *     and `/connections/:connectionId/pricing-sync` (#3150 — the destination
 *     Pricing & sync settings page and the source connection rollup, dual-mode
 *     resolved by capability), plus `/bench` — the pack-bench identity
 *     surface (#2413), which carries no nav entry and is reached by URL at a
 *     terminal;
 *     the former `/inventory/:id` detail route was removed (#1305/#1609) once
 *     `product-detail-page.tsx` subsumed per-item stock detail, and the
 *     `/inventory` list route was removed (#1720) when the products cockpit
 *     absorbed cross-catalog stock browsing)
 *   - 4 guest routes (forgot-password, reset-password, register, confirm-email (#1624)
 *     — login stays eager)
 *   - 1 standalone route: `/bench` — the pack-bench identity surface
 *     (#2413), which carries no nav entry and is reached by URL at a
 *     terminal, and renders outside `AuthenticatedAppLayout` (see the
 *     `standaloneRoutes` comment above)
 *   - 13 plugin routes (allegro callback + setup, prestashop setup, dpd setup,
 *     woocommerce setup, erli setup, subiekt GT setup and subiekt nexo setup
 *     (#1199, split into two by #3464), ksef setup, ksef invoice numbering
 *     (#1577), inpost setup, infakt setup (#1282), eparagony setup (#1909))
 *
 * Routes that are intentionally eager (no page module to defer):
 *   - login (first-paint optimization — see `login.route.tsx`)
 *   - prompt-templates-legacy-redirects (inline `<Navigate>` element)
 *
 * #3307 (review fix): `/invoices` (the list) was briefly an inline
 * `<Navigate>` to `/sales-documents`; it is lazy again (`InvoicesListPage`
 * stays mounted, see `invoices.route.tsx`), and `/sales-documents` +
 * `/sales-documents/fiscal-receipt/:recordId` are two NEW lazy routes —
 * net +2 over the pre-#3307 baseline of 66.
 *
 * Merged with main (#3261): `/inventory/duplicate-positions` diagnostics
 * page added one more authenticated lazy route, bumping the baseline this
 * branch merges onto from 66 to 67 — net +2 over that gives 69.
 *
 * The fulfilment screen merge: `/fulfillment` and `/fulfillment/assign` were
 * two lazy routes over two pages and are now one lazy route plus an inline
 * `<Navigate>` shim on the old path. A redirect loads nothing, so it joins
 * the eager list above rather than this count — net −1, from 70 to 69.
 *
 * #3464 split the single Subiekt wizard into two, one per product: Subiekt GT
 * and Subiekt nexo speak different bridges, so a connection created under the
 * wrong identity points at an adapter that cannot talk to it. That is one more
 * plugin route (12 -> 13), giving 70.
 * #3457: `/settings/packing` (the OMS onboarding wizard) adds one lazy
 * route - from 70 to 71.
 *
 * The task detail page (#3098): `/fulfillment` became an INDEX child so
 * `/fulfillment/works/:workId` could sit beside it — one node became two,
 * net +1, from 71 to 72.
 *
 * #3533 (G03, epic #3507): `/settings/order-tags` — the workspace tag
 * manager — is one more authenticated lazy route, from 72 to 73.
 *
 * #3702 adds the guided Shoper setup route (`connections/new/shoper`), from 73 to 74.
 *
 * #3568 (G08): `/inventory/movements` - the stock movement history - is one
 * more authenticated lazy route, from 74 to 75.
 *
 * #3586 (G11, epic #3516) adds the missing-cost work list `/products/cost-prices`, from 75 to 76.
 *
 * #3555 adds the buyer-email settings list (`settings/buyer-emails`) and its
 * template editor (`settings/buyer-emails/:connectionId/:template`), two lazy
 * routes, from 76 to 78.
 *
 * #3624 adds the bundle form twice (`products/bundles/new` and
 * `products/bundles/:variantId`, one page), from 78 to 80.
 *
 * #3940 adds the gift promotions list (`automations/gifts`) and its composer
 * (`automations/gifts/:ruleId`, `new` included), from 80 to 82.
 *
 * #3943 adds the gift cost report (`analytics/gifts`), from 82 to 83.
 *
 * #3935 moves gift rules to Promotions: `automations/gifts` and its composer
 * become redirects (two lazy routes fewer) and `promotions`, `promotions/new`
 * and `promotions/:promotionId` take their place, from 83 to 84.
 *
 * #4029: `/register` joins `/login` under one eager layout route (so a tab
 * switch does not remount the card), which removes one lazy guest route, and
 * `/settings/login-page` adds one authenticated lazy route - net 0, still 78.
 *
 * #3584 adds the batch issuing screen (`settings/sales-documents/batches/:connectionId`), one
 * lazy route, from 78 to 79.
 *
 * The gifts branch (#3935) and the batch screen (#3584) were counted on separate
 * branches; where they meet the registered tree holds 85 lazy routes.
 *
 * #3974 adds the Shopify plugin's guided setup route (`connections/new/shopify`)
 * and its OAuth callback (`integrations/shopify/connect/callback`), from 85 to 87.
 *
 * The release center adds `whats-new` and `settings/release-center`, from 87 to 89, and the bulk multipack creator (`products/bundles/bulk`) takes it to 90.
 *
 * #4289 adds the buyer data rules page (`settings/buyer-data`), from 90 to 91.
 *
 * The Amazon plugin adds its guided setup route (`connections/new/amazon`), from 91 to 92.
 * The packing rules page (`settings/packing/rules`, #4387) is lazy and takes it from 92 to 93.
 * Furgonetka's setup page (`connections/new/furgonetka`) and OAuth callback
 * (`integrations/furgonetka/connect/callback`, #4501) take it from 93 to 95.
 * DHL Parcel's setup page (`connections/new/dhl`, #4508) takes it to 96.
 *
 * #4437 adds the six sales-documents-per-channel screens (channel, countries, check, connections,
 * a connection's batches, gifts), from 96 to 102.
 *
 * #4563 adds the Help page (`help`), from 102 to 103.
 *
 * #4559 adds the bundles list (`products/bundles`), from 103 to 104.
 *
 * #4553 gives `/` the Start page and turns the `/analytics` redirect back into
 * the lazy analytics route, from 104 to 105.
 *
 * #4624 adds the returns receive screen (`returns/receive`) and its bench twin
 * (`/bench/returns`), from 105 to 107.
 *
 * #3609 adds the buyer messages inbox (`orders/messages`), one more, to 108 with #4624.
 * #4624 E7 adds the returns reasons report (`returns/report`), one more, to 109.
 *
 * #831 adds the courier handover page (`shipments/handover`), from 105 to 106.
 *
 * #4472 adds the mailboxes page (`settings/mailboxes`), which replaces the old
 * "Mail" settings dialog, from 106 to 107. Buyer emails then move into
 * Automations: the two `settings/buyer-emails` routes become redirects and the
 * email editor (`automations/emails/:template`) is added, from 107 to 106.
 *
 * Merged with main: 109 (this branch) + 1 (#831 courier handover, net of #4472) = 110.
 * Merged with main again: + 1 (#3775 payment kinds, `orders/payments`) = 111.
 * #4702 adds the Fakturownia setup page (`connections/new/fakturownia`) = 112.
 * + 1 (#3152 price changes page, `listings/price-changes`) = 113.
 * + 1 (#3599 buyer blocklist, `settings/buyer-blocklist`) = 114.
 *
 * #4690 adds the InPost Buy setup page (`connections/new/inpost-vonhalsky`), from 114 to 115.
 */
const EXPECTED_LAZY_ROUTE_COUNT = 115;

describe('route lazy contract', () => {
  it(`the registered route tree contains exactly ${EXPECTED_LAZY_ROUTE_COUNT} lazy routes`, () => {
    // Exact equality, not a lower bound: any single regression from `lazy`
    // back to eager `element` shifts the count down by one and fails here.
    expect(lazyRoutes.length).toBe(EXPECTED_LAZY_ROUTE_COUNT);
  });

  it.each(lazyRoutes.map((route, i) => [i, route] as const))(
    'lazy route [%i] resolves to a Component or element',
    async (_index, route) => {
      // `collectLazyRoutes` only includes routes whose `lazy` is a callable
      // function (vs the per-property object form RR v7 also supports), but
      // TS can't propagate that narrowing through the array; re-assert here.
      const resolver = route.lazy;
      if (typeof resolver !== 'function') {
        throw new Error('expected lazy to be a function-form resolver');
      }
      const result = await resolver();
      expect(result).toBeDefined();
      const hasComponentOrElement =
        ('Component' in result && result.Component !== undefined) ||
        ('element' in result && result.element !== undefined);
      expect(hasComponentOrElement).toBe(true);
    }
  );
});
