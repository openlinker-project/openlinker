/**
 * Nav registry
 *
 * Static data + builder helper for the FE chrome's sidebar nav. Previously
 * lived inside `app-shell.tsx` as an inline `buildNavGroups()` function;
 * extracted in #610 so plugins can contribute admin-only items via
 * `NavContribution.requiresRole` and so future extension points can grow
 * without touching the shell.
 *
 * Since #4551 the menu is "variant F": a headless top block, four groups named
 * after the operator's work (Sales, Catalog, Warehouse & shipping,
 * Administration) and at most one level of submenus. Adding a page is one
 * entry here; its breadcrumb group must match the group it sits in
 * (`crumbSectionOf`, checked by `routes/nav-crumb-groups.test.ts`).
 *
 * Plugin nav contributions are still merged via
 * `mergePluginNavContributions` from `plugins/merge-nav-contributions.ts`.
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
import {
  isNavParent,
  type AppSectionKey,
  type BaseNavGroup,
  type BaseNavItem,
  type BaseNavParent,
  type LiveNavEntry,
  type LiveNavItem,
  type NavCountKey,
  type NavGroup,
  type NavItemGates,
} from './nav-registry.types';

// The primary reads of these pages (`GET /analytics/*`, `GET /orders`,
// `GET /customers`, `GET /invoices`, `GET /connections`, the stock history, the
// cost worklist, `GET /promotions`) are `@Roles('admin', 'operator', 'viewer')`.
// A `packer` (empty `ROLE_PERMISSIONS` grant, #2413) would 403 on the first
// request the page makes, so the entry is hidden from it (#3221). There is no
// permission to gate on for a packer, hence a role list.
const READERS = ['admin', 'operator', 'viewer'] as const;

/**
 * Canonical sidebar composition. The shell consumes whatever this builder
 * resolves at render time after filtering by session role and folding plugin
 * contributions in.
 *
 * Not here on purpose: `/whats-new` (it lives under the bell in the top bar,
 * #4148).
 */
export const BASE_NAV_GROUPS: readonly BaseNavGroup[] = [
  {
    kind: 'live',
    section: 'start',
    headless: true,
    items: [
      // The Start page (#4553) is built from reader-gated reads (pipeline,
      // sales, sync jobs, trust), so it carries the same readers gate.
      { to: '/', page: 'start', icon: 'home', end: true, requiresRole: READERS },
      {
        kind: 'parent',
        section: 'analytics',
        icon: 'analytics',
        children: [
          { to: '/analytics', page: 'analytics', index: true, requiresRole: READERS },
          { to: '/analytics/gifts', page: 'giftCost', requiresRole: READERS },
        ],
      },
    ],
  },
  {
    kind: 'live',
    section: 'sales',
    items: [
      {
        kind: 'parent',
        section: 'orders',
        icon: 'orders',
        children: [
          { to: '/orders', page: 'orders', index: true, countKey: 'orders', requiresRole: READERS },
          {
            to: '/orders/failed',
            page: 'failedOrders',
            navLabel: 'failedOrders',
            countKey: 'failedOrders',
            requiresRole: READERS,
          },
          {
            to: '/orders/dispatch-risk',
            page: 'dispatchRisk',
            navLabel: 'dispatchRisk',
            countKey: 'dispatchRisk',
            requiresRole: READERS,
          },
          // Buyer messages (#3609); every read is `@Roles('admin', 'operator', 'viewer')`.
          { to: '/orders/messages', page: 'buyerMessages', requiresRole: READERS },
        ],
      },
      // No `countKey`: the #2334 returns contract exposes no counts endpoint
      // the nav could read, and a badge is worse absent than wrong.
      {
        kind: 'parent',
        section: 'returns',
        icon: 'returns',
        children: [
          { to: '/returns', page: 'returns', index: true },
          // The receiving screen, one click from anywhere: parcels arrive all day.
          { to: '/returns/receive', page: 'returnsReceive' },
        ],
      },
      {
        to: '/customers',
        page: 'customers',
        icon: 'customers',
        countKey: 'customers',
        requiresRole: READERS,
      },
      { to: '/sales-documents', page: 'salesDocuments', icon: 'docs', requiresRole: READERS },
    ],
  },
  {
    kind: 'live',
    section: 'catalog',
    items: [
      {
        kind: 'parent',
        section: 'products',
        icon: 'products',
        children: [
          { to: '/products', page: 'products', index: true },
          { to: '/products/cost-prices', page: 'costPrices', requiresRole: READERS },
          { to: '/products/bundles', page: 'bundles' },
        ],
      },
      {
        kind: 'parent',
        section: 'listings',
        icon: 'offers',
        children: [
          { to: '/listings', page: 'listings', index: true, countKey: 'listings' },
          {
            to: '/listings/price-changes',
            page: 'priceChanges',
            countKey: 'priceChanges',
            requiresRole: READERS,
          },
        ],
      },
      { to: '/promotions', page: 'promotions', icon: 'promo', requiresRole: READERS },
    ],
  },
  {
    kind: 'live',
    section: 'warehouse',
    items: [
      // ONE entry, since the staffing board and the worklist merged into one
      // screen. No `countKey`: the #2406 read exposes no counts endpoint.
      // `fulfillment:read` (#3736) is held by admin + operator + viewer; every
      // write stays behind `orders:write`. `requiresOms` (#3505): with routing
      // off no fulfilment task is ever created, so the screen is empty.
      {
        to: '/fulfillment',
        page: 'fulfilment',
        icon: 'fulfil',
        requiresPermission: 'fulfillment:read',
        requiresOms: true,
      },
      // An admin or operator checking the floor needs a way in; a packer never
      // sees this sidebar (every app address redirects it to `/bench`, #3096).
      // `bench:read` mirrors the bench routes' own `@Roles` lists
      // (`scripts/check-bench-write-roles.mjs`). The bench packs fulfilment
      // tasks, which only routing creates (#3505).
      {
        to: '/bench',
        page: 'packBench',
        icon: 'pack',
        requiresPermission: 'bench:read',
        requiresOms: true,
      },
      {
        kind: 'parent',
        section: 'shipments',
        icon: 'ship',
        children: [
          { to: '/shipments', page: 'shipments', index: true },
          // The courier comes for the parcels this list holds (#831).
          { to: '/shipments/handover', page: 'courierHandover' },
        ],
      },
      // Read-only history (#3568).
      {
        to: '/inventory/movements',
        page: 'stockMovements',
        icon: 'movements',
        requiresRole: READERS,
      },
    ],
  },
  {
    kind: 'live',
    section: 'administration',
    items: [
      // No `countKey`: `GET /automations/summary` reports rule counts per
      // trigger, not an attention count. Permission-gated (#2358 review I5):
      // `AutomationsController` is `@Roles('admin', 'operator')`, and
      // `automations:read` is held by exactly admin + operator.
      {
        kind: 'parent',
        section: 'automations',
        icon: 'automation',
        children: [
          {
            to: '/automations',
            page: 'automations',
            index: true,
            requiresPermission: 'automations:read',
          },
          {
            to: '/automations/activity',
            page: 'runLog',
            navLabel: 'automationRuns',
            requiresPermission: 'automations:read',
          },
        ],
      },
      // System health shows OpenLinker's own services, so it sits with the
      // connections that feed them.
      {
        kind: 'parent',
        section: 'connections',
        icon: 'connections',
        children: [
          { to: '/connections', page: 'connections', index: true, countKey: 'connections' },
          { to: '/adapters', page: 'adapters', navLabel: 'availableIntegrations' },
          { to: '/insights', page: 'insights', requiresRole: READERS },
        ],
      },
      {
        kind: 'parent',
        section: 'diagnostics',
        icon: 'system',
        children: [
          { to: '/jobs-logs', page: 'jobsLogs', navLabel: 'jobs', countKey: 'jobsFailed' },
          { to: '/webhook-deliveries', page: 'webhooks', countKey: 'webhooksFailed' },
          { to: '/cursors', page: 'cursors' },
          // `@Roles('admin')`, and hidden rather than locked in demo mode.
          {
            to: '/duplicate-positions',
            page: 'duplicatePositions',
            navLabel: 'duplicatePositions',
            requiresRole: ['admin'],
          },
        ],
      },
      {
        kind: 'parent',
        section: 'settings',
        icon: 'settings',
        children: [
          { to: '/settings', page: 'settings', index: true },
          { to: '/users', page: 'users', adminArea: true },
          { to: '/settings/mcp-tokens', page: 'mcpTokens', adminArea: true },
          {
            to: '/ai/prompt-templates',
            page: 'promptTemplates',
            adminArea: true,
            requiresAiUi: true,
          },
          {
            to: '/ai/provider-settings',
            page: 'providerSettings',
            adminArea: true,
            requiresAiUi: true,
          },
        ],
      },
      { to: '/help', page: 'help', icon: 'help' },
    ],
  },
];

/**
 * Counts that mean "look at this". A closed submenu rolls these up from its
 * children; totals (orders, customers, listings, connections) never roll up,
 * because a sum of totals reads as a sum of problems.
 */
export const ATTENTION_COUNT_KEYS: readonly NavCountKey[] = [
  'jobsFailed',
  'webhooksFailed',
  'failedOrders',
  'dispatchRisk',
];

export function isAttentionCount(key: NavCountKey | undefined): boolean {
  return key !== undefined && ATTENTION_COUNT_KEYS.includes(key);
}

/** One base leaf with where it sits: its group, and its submenu if any. */
export interface BaseNavLeafRef {
  item: BaseNavItem;
  group: BaseNavGroup;
  parent?: BaseNavParent;
}

/** Every base leaf, depth-first in menu order. */
export function baseNavLeaves(groups: readonly BaseNavGroup[] = BASE_NAV_GROUPS): BaseNavLeafRef[] {
  return groups.flatMap((group) =>
    group.items.flatMap((entry) =>
      isNavParent(entry)
        ? entry.children.map((item) => ({ item, group, parent: entry }))
        : [{ item: entry, group }]
    )
  );
}

/**
 * The breadcrumb group a page under this entry must declare: the group's
 * heading, or for the headless top block (which shows no heading) the submenu
 * the page lives in, else the block's own section.
 */
export function crumbSectionOf({ group, parent }: Omit<BaseNavLeafRef, 'item'>): AppSectionKey {
  return group.headless ? parent?.section ?? group.section : group.section;
}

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

function toLiveNavItem(item: BaseNavItem, copy: AppCopy, inSubmenu: boolean): LiveNavItem {
  const title = copy.pages[item.page];
  const label = inSubmenu && item.navLabel !== undefined ? copy.navLabels[item.navLabel] : title;
  return {
    to: item.to,
    label,
    title,
    end: item.end,
    countKey: item.countKey,
    icon: item.icon,
    index: item.index,
  };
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

export interface NavLeafAccessInput extends NavItemVisibilityInput {
  isAdmin: boolean;
  demoMode: boolean;
  omsRouting: OmsRoutingState;
}

/**
 * What a session gets for one entry, shared by the sidebar and ⌘K so the two
 * cannot disagree: usable, shown locked (an admin area in demo mode, #1379), or
 * not shown. ⌘K lists only `open` entries, so it can never route around a lock.
 */
export function navLeafAccess(
  item: BaseNavItem,
  { isAdmin, demoMode, permissions, role, omsRouting }: NavLeafAccessInput
): 'open' | 'locked' | 'hidden' {
  if (!isNavItemVisible(item, { permissions, role }) || !isOmsNavItemVisible(item, omsRouting)) {
    return 'hidden';
  }
  // Hidden for every role and in demo mode too: a locked row would still
  // advertise an assistant that is not launched yet (#4549).
  if (item.requiresAiUi === true && !isAiUiEnabled()) return 'hidden';
  if (item.adminArea === true && !isAdmin) return demoMode ? 'locked' : 'hidden';
  return 'open';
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
  return baseNavLeaves().some(
    ({ item }) => item.requiresOms === true && isNavItemVisible(item, { permissions, role })
  );
}

/**
 * Build the sidebar nav composition for the current session.
 *
 * Each entry goes through {@link navLeafAccess}: per-item permission
 * (#2358 review I5), role (#3076/#3108) and routing (#3505) gates, then the
 * admin-area rule (#1379) - admins keep live access in every mode, a non-admin
 * sees an admin area locked in demo mode and not at all otherwise.
 *
 * A submenu whose children are all gated away is dropped; one left with a
 * single usable child becomes a plain row under the submenu's name and icon,
 * since a submenu of one only adds a click. A group left empty is dropped, as
 * an empty heading advertises a section the session cannot reach.
 *
 * Plugin contributions are then folded in via `mergePluginNavContributions`,
 * which applies its own `requiresRole` gate against the session role.
 */
export function buildNavGroups({
  isAdmin,
  demoMode,
  permissions = [],
  role,
  omsRouting = 'unknown',
  copy = getMessages('app'),
}: BuildNavGroupsInput): NavGroup[] {
  const access = { isAdmin, demoMode, permissions, role, omsRouting };
  const leaf = (item: BaseNavItem, inSubmenu: boolean): LiveNavItem | null => {
    const state = navLeafAccess(item, access);
    if (state === 'hidden') return null;
    const live = toLiveNavItem(item, copy, inSubmenu);
    return state === 'locked' ? { ...live, locked: navDemoRestrictedMessage() } : live;
  };

  const baseGroups: NavGroup[] = [];
  for (const group of BASE_NAV_GROUPS) {
    const items: LiveNavEntry[] = group.items.flatMap((entry): LiveNavEntry[] => {
      if (!isNavParent(entry)) {
        const item = leaf(entry, false);
        return item ? [item] : [];
      }
      const label = copy.sections[entry.section];
      const children = entry.children.flatMap((child) => leaf(child, true) ?? []);
      if (children.length === 0) return [];
      if (children.length === 1 && children[0].locked === undefined) {
        const [only] = children;
        return [{ ...only, label, icon: entry.icon, index: undefined }];
      }
      return [{ kind: 'parent', id: entry.section, label, icon: entry.icon, children }];
    });
    if (items.length === 0) continue;
    baseGroups.push({
      kind: 'live',
      id: group.section,
      label: copy.sections[group.section],
      items,
      ...(group.headless ? { headless: true } : {}),
    });
  }

  const contributions = plugins.flatMap((plugin) => plugin.build?.navItems ?? []);
  return mergePluginNavContributions(baseGroups, contributions, { isAdmin });
}
