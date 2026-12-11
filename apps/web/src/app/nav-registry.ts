/**
 * Nav registry
 *
 * Static data + builder helper for the FE chrome's sidebar nav. Previously
 * lived inside `app-shell.tsx` as an inline `buildNavGroups()` function;
 * extracted in #610 so plugins can contribute admin-only items via
 * `NavContribution.requiresRole` and so future extension points (a third
 * role, a different group ordering) can grow without touching the shell.
 *
 * Plugin nav contributions are still merged via
 * `mergePluginNavContributions` from `plugins/merge-nav-contributions.ts`;
 * the only change is that this module now owns the base groups and the
 * role-gate filter that runs before merging.
 *
 * @module app
 * @see nav-registry.types.ts — the type and guard exports
 * @see plugins/merge-nav-contributions.ts — plugin contribution merge logic
 */
import { mergePluginNavContributions } from '../plugins/merge-nav-contributions';
import { plugins } from '../plugins';
import { isAiUiEnabled } from '../shared/config/ai-ui';
import { navDemoRestrictedMessage } from '../shared/config/demo-mode';
import { getMessages, type Messages, type ResolvedCopy } from '../shared/i18n';
import type { Permission, Session } from '../shared/auth/session.types';
import type { OmsRoutingState } from '../features/fulfillment-authority';
import type {
  BaseNavGroup,
  BaseNavItem,
  LiveNavItem,
  NavGroup,
  NavItemGates,
} from './nav-registry.types';

/**
 * Canonical sidebar composition. The shell consumes whatever this builder
 * resolves at render time after filtering by session role and folding plugin
 * contributions in.
 */
export const BASE_NAV_GROUPS: readonly BaseNavGroup[] = [
  {
    kind: 'live',
    section: 'operations',
    items: [
      // Role-gated (#3221): the primary read (`GET /analytics/sales` et al.)
      // is `@Roles('admin', 'operator', 'viewer')` on every analytics
      // controller — a `packer` (empty `ROLE_PERMISSIONS` grant, #2413) 403s
      // on the first request the page makes.
      { to: '/', page: 'analytics', end: true, requiresRole: ['admin', 'operator', 'viewer'] },
      // Role-gated (#3221): its first read, `GET /connections`, is
      // `@Roles('admin', 'operator', 'viewer')` — same 403 for `packer`.
      { to: '/insights', page: 'insights', requiresRole: ['admin', 'operator', 'viewer'] },
      // Role-gated (#3221): `GET /orders` is
      // `@Roles('admin', 'operator', 'viewer')` — same 403 for `packer`.
      {
        to: '/orders',
        page: 'orders',
        countKey: 'orders',
        requiresRole: ['admin', 'operator', 'viewer'],
      },
      { to: '/products', page: 'products' },
      // Read-only history (#3568); the read is `@Roles('admin', 'operator', 'viewer')`,
      // so a `packer` would 403 on the first request.
      {
        to: '/inventory/movements',
        page: 'stockMovements',
        requiresRole: ['admin', 'operator', 'viewer'],
      },
      // Role-gated (#3221): `GET /customers` is
      // `@Roles('admin', 'operator', 'viewer')` — same 403 for `packer`.
      {
        to: '/customers',
        page: 'customers',
        countKey: 'customers',
        requiresRole: ['admin', 'operator', 'viewer'],
      },
      { to: '/listings', page: 'listings', countKey: 'listings' },
      { to: '/shipments', page: 'shipments' },
      // ONE entry, since the staffing board and the worklist merged into one
      // screen. No `countKey`: the #2406 read exposes no counts endpoint the
      // nav could read, and a badge is worse absent than wrong (the `/returns`
      // precedent below). Permission-gated (#3340, wording corrected at #3368):
      // gated on `fulfillment:read` (#3736), held by admin + operator +
      // viewer: the board and the task detail are readable by a viewer (incl.
      // the public demo), while every write stays behind `orders:write`.
      // `packer` does not hold it (#3221), so a packer 403s here as before.
      //
      // `requiresOms` (#3505): with routing switched off no fulfilment task is
      // ever created, so the screen is empty by construction.
      {
        to: '/fulfillment',
        page: 'fulfilment',
        requiresPermission: 'fulfillment:read',
        requiresOms: true,
      },
      // The bench itself (#2413) had no way in but a typed URL. A packer never
      // needs this entry: since #3096 every app address redirects a bench-only
      // session to `/bench` (`AuthenticatedAppLayout`), and `/bench` renders
      // outside that layout on purpose, so they get no sidebar at all - but an
      // admin or operator checking the floor had to know the path by heart.
      //
      // Gated on `bench:write` (#3439/#3424), held by exactly admin + operator
      // + packer — the same set as the bench's own routes,
      // `@Roles('admin', 'operator', 'packer')` on `BenchWorkController` et
      // al. `scripts/check-bench-write-roles.mjs` keeps that grant identical
      // to those `@Roles` lists, so this entry and the routes it points at
      // can't drift apart. A `viewer` shown this entry would 403 on the first
      // request the page makes. `requiresOms` (#3505): the bench packs
      // fulfilment tasks, which only routing creates.
      {
        to: '/bench',
        page: 'packBench',
        requiresPermission: 'bench:read',
        requiresOms: true,
      },
      // No `countKey`: the #2334 returns contract exposes no counts endpoint
      // the nav could read, and a badge is worse absent than wrong.
      { to: '/returns', page: 'returns' },
      // Role-gated: `GET /promotions` is `@Roles('admin', 'operator', 'viewer')`, so a
      // `packer` would 403 on the first request the page makes.
      { to: '/promotions', page: 'promotions', requiresRole: ['admin', 'operator', 'viewer'] },
      // No `countKey`: `GET /automations/summary` reports rule counts per
      // trigger, not an attention count — a badge showing how many rules exist
      // would read as how many need looking at.
      // Permission-gated (#2358 review I5): `AutomationsController` is
      // `@Roles('admin', 'operator')` on every route, so a `viewer` shown this
      // entry gets a 403 on the first request the page makes. `automations:read`
      // is held by exactly admin + operator in `ROLE_PERMISSIONS`.
      { to: '/automations', page: 'automations', requiresPermission: 'automations:read' },
      // Role-gated (#3221): its primary read, `GET /invoices`
      // (`InvoicingController`), is `@Roles('admin', 'operator', 'viewer')` —
      // same 403 for `packer`. Every other read on the page carries the same
      // guard, so this is not a partial fix. Renamed from "Invoices" to
      // "Sales documents" (invoicing/fiscalization routing); the gate
      // carries over unchanged.
      {
        to: '/sales-documents',
        page: 'salesDocuments',
        requiresRole: ['admin', 'operator', 'viewer'],
      },
    ],
  },
  {
    kind: 'live',
    section: 'diagnostics',
    items: [
      { to: '/jobs-logs', page: 'jobsLogs', countKey: 'jobsFailed' },
      { to: '/webhook-deliveries', page: 'webhooks', countKey: 'webhooksFailed' },
      { to: '/cursors', page: 'cursors' },
      {
        to: '/duplicate-positions',
        page: 'duplicatePositions',
        requiresRole: ['admin'],
      },
    ],
  },
  {
    kind: 'live',
    section: 'platform',
    items: [
      { to: '/connections', page: 'connections', countKey: 'connections' },
      { to: '/adapters', page: 'adapters' },
      { to: '/settings', page: 'settings' },
      { to: '/whats-new', page: 'whatsNew' },
    ],
  },
  {
    kind: 'live',
    section: 'ai',
    requiresRole: 'admin',
    items: [
      { to: '/ai/prompt-templates', page: 'promptTemplates' },
      { to: '/ai/provider-settings', page: 'providerSettings' },
    ],
  },
  {
    kind: 'live',
    section: 'administration',
    requiresRole: 'admin',
    items: [{ to: '/users', page: 'users' }],
  },
  // The `Planned` group is gone: `Automations` was its only item and #2364
  // made it real. `PlannedNavGroup` and the shell's `kind: 'planned'` branch
  // stay — a plugin may still contribute one, and
  // `merge-nav-contributions.test.ts` exercises that path against its own
  // fixture — so neither is dead code.
];

export interface NavItemVisibilityInput {
  permissions?: readonly Permission[];
  role?: string;
}

/**
 * Shared per-item visibility rule (#3108) — a single source of truth for
 * "does this session see this item", consumed by both the sidebar
 * (`buildNavGroups`) and the command palette (`command-palette-provider.tsx`).
 * Before this, each caller re-implemented the permission check inline and
 * ⌘K had no role check at all, so a `requiresRole`-gated item would have been
 * reachable via the palette even when hidden from the sidebar.
 *
 * An item declaring neither gate is visible to everyone (pre-existing
 * behaviour); one declaring both must satisfy both.
 */
export function isNavItemVisible(
  item: NavItemGates,
  { permissions = [], role }: NavItemVisibilityInput
): boolean {
  if (item.requiresPermission !== undefined && !permissions.includes(item.requiresPermission)) {
    return false;
  }
  if (
    item.requiresRole !== undefined &&
    (role === undefined || !(item.requiresRole as readonly string[]).includes(role))
  ) {
    return false;
  }
  return true;
}

/**
 * The role a nav gate reads from a session — the single derivation feeding
 * {@link isNavItemVisible}, for both the sidebar and ⌘K.
 *
 * Extracted by #3108's review. The visibility RULE was already shared; its
 * INPUT was spelled twice and not identically — `app-shell.tsx` had
 * `isReady && session.status === 'authenticated' ? session.user?.role : undefined`
 * and `command-palette-provider.tsx` the same expression without `isReady`.
 * That is exactly the argument this PR used for extracting `isNavItemVisible`
 * ("two independent implementations is how ⌘K became a way around whichever one
 * drifted"), applied one level up.
 *
 * ## Why there is no `isReady` parameter
 *
 * It would be redundant, not merely optional. `SessionProvider` starts at
 * `ANONYMOUS_SESSION` and `refreshSession` calls `setSession(next)` and
 * `setIsReady(true)` in the SAME callback, so React batches them and no render
 * ever observes `status === 'authenticated'` while `isReady` is false —
 * `clearSession` only moves in the safe direction (back to anonymous, leaving
 * `isReady` true). An unresolved session therefore already yields `undefined`
 * here, which `isNavItemVisible` treats as "no role known" and fails CLOSED.
 *
 * Do not add one back without re-checking that ordering: if a future provider
 * ever restores a session optimistically before validating it, this function —
 * not its two call sites — is where the extra condition belongs.
 */
export function navRoleOf(session: Session): string | undefined {
  return session.status === 'authenticated' ? session.user?.role : undefined;
}

export interface BuildNavGroupsInput {
  isAdmin: boolean;
  demoMode: boolean;
  /**
   * The session's permissions, from `GET /me`. Items declaring
   * `requiresPermission` are dropped when it is absent. Defaults to empty so an
   * anonymous / not-yet-resolved session sees no permission-gated item rather
   * than every one of them.
   */
  permissions?: readonly Permission[];
  /**
   * The session's own role string (`SessionUser.role`, untyped as `string` on
   * the backend — it may be a role the FE chrome's own `Role` union doesn't
   * name, e.g. `viewer`). Items declaring `requiresRole` (#3108) are dropped
   * unless this matches one of the item's allowed roles. Left untyped against
   * `Role` deliberately: a raw string comparison degrades safely for a role
   * this union doesn't know about, whereas casting an unrecognised value to
   * `Role` would claim a type guarantee that isn't true.
   */
  role?: string;
  /**
   * Whether fulfilment routing is on (#3505), for `requiresOms` items.
   * Defaults to `unknown`, which hides them — same "not resolved yet sees no
   * gated item" posture as `permissions`.
   */
  omsRouting?: OmsRoutingState;
  /**
   * The `app` namespace in the active language, from `useMessages('app')` in
   * the caller. Labels are read from it here, at render time, so a language
   * switch reaches the nav. Defaults to the active language outside React.
   */
  copy?: AppCopy;
}

/** The `app` namespace, as `useMessages('app')` returns it. */
export type AppCopy = ResolvedCopy<Messages['app']>;

function toLiveNavItem(item: BaseNavItem, copy: AppCopy): LiveNavItem {
  const { page, ...rest } = item;
  return { ...rest, label: copy.pages[page] };
}

/**
 * The `requiresOms` gate (#3505), shared by the sidebar and the command
 * palette so the two cannot disagree.
 *
 * `unreadable` SHOWS the item on purpose: the status read failing says nothing
 * about whether routing is on, and hiding the entry would cost an operator the
 * screen for as long as one endpoint is down. `unknown` (not answered yet)
 * hides it, so a routing-off install never flashes the entry while loading.
 */
export function isOmsNavItemVisible(item: NavItemGates, omsRouting: OmsRoutingState): boolean {
  if (item.requiresOms !== true) return true;
  return omsRouting === 'on' || omsRouting === 'unreadable';
}

/**
 * The AI group is withheld whole until the assistant launches (#4549), for
 * every role and in demo mode too: a locked "restricted" group would still
 * advertise a feature that is not there yet. Shared by the sidebar and the
 * command palette so the two cannot disagree.
 */
export function isNavGroupWithheld(group: BaseNavGroup): boolean {
  return group.section === 'ai' && !isAiUiEnabled();
}

/**
 * Whether this session passes the permission and role gates of any
 * `requiresOms` item — i.e. whether the routing-state read is worth issuing at
 * all. A session that could not see those entries anyway (a viewer) skips the
 * request rather than making one the API may refuse. Same `isNavItemVisible`
 * rule as the sidebar, so the two cannot disagree about who sees what.
 */
export function sessionNeedsOmsRouting(
  permissions: readonly Permission[] = [],
  role?: string
): boolean {
  return BASE_NAV_GROUPS.some(
    (group) =>
      group.kind === 'live' &&
      group.items.some(
        (item) => item.requiresOms === true && isNavItemVisible(item, { permissions, role })
      )
  );
}

/**
 * Build the sidebar nav composition for the current session.
 *
 * Role-gated groups (`requiresRole: 'admin'`) are handled per context:
 * - **Admins** keep full live access in every mode, including demo — a demo
 *   admin still administers AI templates / users (#1379).
 * - **Non-admins in demo mode**: shown as a `restricted` group — visible,
 *   greyed-out, and locked with a tooltip — so the demo advertises that the
 *   feature exists but is off in the read-only demo.
 * - **Non-admins in normal mode**: filtered out entirely (unchanged; no
 *   client-side permission enforcement at render).
 *
 * Plugin contributions are then folded in via `mergePluginNavContributions`,
 * which applies the same `requiresRole` gate against the session role.
 */
export function buildNavGroups({
  isAdmin,
  demoMode,
  permissions = [],
  role,
  omsRouting = 'unknown',
  copy = getMessages('app'),
}: BuildNavGroupsInput): NavGroup[] {
  const baseGroups: NavGroup[] = [];
  for (const group of BASE_NAV_GROUPS) {
    if (isNavGroupWithheld(group)) continue;
    const label = copy.sections[group.section];
    if (group.requiresRole === 'admin' && !isAdmin) {
      // Non-admin: locked-but-visible in demo, hidden otherwise.
      if (demoMode) {
        baseGroups.push({
          kind: 'restricted',
          label,
          items: group.items.map((item) => ({ label: copy.pages[item.page] })),
          reason: navDemoRestrictedMessage(),
        });
      }
      continue;
    }
    // Per-ITEM gates: permission (#2358 review I5), role (#3076/#3108) and
    // routing (#3505). A group whose every item is gated away is dropped
    // entirely — an empty group heading advertises a section the session
    // cannot reach.
    const items = group.items
      .filter(
        (item) =>
          isNavItemVisible(item, { permissions, role }) && isOmsNavItemVisible(item, omsRouting)
      )
      .map((item) => toLiveNavItem(item, copy));
    if (items.length === 0) continue;
    baseGroups.push({
      kind: 'live',
      id: group.section,
      label,
      items,
      ...(group.requiresRole !== undefined ? { requiresRole: group.requiresRole } : {}),
    });
  }

  const contributions = plugins.flatMap((plugin) => plugin.build?.navItems ?? []);
  return mergePluginNavContributions(baseGroups, contributions, { isAdmin });
}
