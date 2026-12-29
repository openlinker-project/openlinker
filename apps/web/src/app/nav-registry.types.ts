/**
 * Nav registry types
 *
 * Type definitions for the FE chrome's nav-group registry and route-colocated
 * breadcrumb metadata. Plugins consume these types when declaring nav
 * contributions (`NavContribution.requiresRole`) and routes when declaring
 * crumb metadata (`route.handle = { crumb: { group, page } }`).
 *
 * Lives in a `*.types.ts` sibling of `nav-registry.ts` per the engineering-
 * standards rule on separating type definitions from implementations.
 *
 * @module app
 * @see nav-registry.ts — `BASE_NAV_GROUPS` data + `buildNavGroups` helper
 * @see breadcrumbs.ts — `resolveCrumbFromMatches` consumes `isCrumbHandle`
 */
import type { Permission } from '../shared/auth/session.types';
import type { Messages } from '../shared/i18n';
import type { NavCounts } from './hooks/use-nav-counts';
import type { NavIconName } from './nav-icons';

/** A section of the app (nav group heading, breadcrumb group): a key of `app.sections`. */
export type AppSectionKey = keyof Messages['app']['sections'];

/** A page of the app (nav item, breadcrumb title): a key of `app.pages`. */
export type AppPageKey = keyof Messages['app']['pages'];

/** A short sidebar label for a submenu row whose page title is longer: a key of `app.navLabels`. */
export type AppNavLabelKey = keyof Messages['app']['navLabels'];

/**
 * Roles that the FE chrome gates against. Runtime array + derived union
 * follows the `as const` pattern from engineering standards § "Union Types".
 *
 * `'packer'` (#3107, ADR-071/#2413) is narrower than `'operator'` and
 * deliberately carries an EMPTY `ROLE_PERMISSIONS` grant on the backend — a
 * packer's access is enforced purely route-by-route via `@Roles(...)`, not
 * via any `Permission`. That is exactly why the item-level
 * `LiveNavItem.requiresRole` gate exists (#3108): `requiresPermission` has
 * nothing to check a packer session against, so "packer may see this item"
 * can only be expressed as a role check.
 *
 * ## This union is NOT what the group and contribution gates accept
 *
 * An earlier version of this docblock said `'operator'` was included "so nav
 * groups can declare `requiresRole: 'operator'` … without any further type
 * changes". That was false, and falsest in the worst direction: the contribution
 * gate compares for EQUALITY against `'admin'` and nothing else
 * (`plugins/merge-nav-contributions.ts` - `contribution.requiresRole === 'admin' && !isAdmin`),
 * as did the group gate base groups carried until #4551 moved the admin-only
 * entries onto {@link BaseNavItem.adminArea} - so a contribution declaring any
 * OTHER member of this union was an inert gate that stayed visible to everyone. On a field whose only purpose is
 * access gating, that fails **open**. `docs/frontend-architecture.md §
 * Access Control And UI Visibility` names the inverse hazard ("a typo
 * type-checks and silently evaluates false") as the reason a role is never
 * compared inline; this is the same defect pointing the other way.
 *
 * Rather than restate the limit in prose and leave the wider type standing, the
 * gate field is typed {@link GroupRoleGate} - so the state the comment
 * used to describe wrongly is now one the compiler refuses. See that type for
 * what to do when a second role genuinely needs group-level gating.
 *
 * The backend's `UserRoleValues` also carries `'viewer'` (#3221) — added here
 * because the per-item `requiresRole` gate (#3108) needed to name it: `packer`
 * appears in `@Roles(...)` on exactly the three bench controllers, so a packer
 * sees every other entry in the ungated `Operations` group and 403s on the
 * ones whose primary read excludes it (Analytics, Insights, Orders,
 * Customers, Sales documents — see `nav-registry.ts`'s `requiresRole:
 * ['admin', 'operator', 'viewer']` declarations). `Fulfilment` 403s a packer
 * too, but it's gated on `requiresPermission: 'orders:write'` instead — that
 * permission-proxy gate (#3340/#3368) already excludes `packer` as a side
 * effect, so it needed no `requiresRole` of its own. `viewer`-only UI
 * behaviour that is NOT a nav-item gate is still resolved elsewhere (e.g.
 * `app-shell.tsx`'s own `isViewerOnly` check against `session.user.role`
 * directly).
 *
 * As of #3221 this union IS a full copy of the backend's `UserRoleValues`,
 * in the same order. `scripts/check-permission-mirror.mjs` (under
 * `pnpm check:invariants`) fails the build if the two drift: a role missing
 * from this array fails **closed** for the nav (the item just stays hidden,
 * never a 403), so without that check the failure would be silent.
 */
export const RoleValues = ['admin', 'operator', 'viewer', 'packer'] as const;
export type Role = (typeof RoleValues)[number];

/**
 * The only role a CONTRIBUTION-level gate actually honours.
 *
 * Deliberately narrower than {@link Role}: the consumer tests
 * `requiresRole === 'admin'`, so `'admin'` is the whole of what the field can
 * mean. Typing them as the full union let a declaration type-check
 * and then silently do nothing — see the {@link RoleValues} docblock.
 *
 * **Widening this is a two-file change, never a one-file one.** Add the value
 * here only together with the gate that reads it, in
 * `plugins/merge-nav-contributions.ts`, which must then compare against the
 * SESSION role rather than the `isAdmin` boolean it takes today.
 * The item-level `LiveNavItem.requiresRole` (#3108) is the worked example of
 * that shape and is typed `readonly Role[]`, because it really is honoured for
 * every member.
 */
export type GroupRoleGate = 'admin';

export type NavCountKey = keyof NavCounts;

/**
 * One leaf nav item under a live nav group. Mirrors the existing shape that
 * `app-shell.tsx` consumed inline before #610.
 */
export interface LiveNavItem {
  countKey?: NavCountKey;
  end?: boolean;
  label: string;
  /**
   * Declarative PERMISSION gate for a single item (#2358 review I5).
   *
   * `requiresRole` on a group cannot express this case: `/automations` lives in
   * the ungated `Operations` group alongside nine items every role may open, and
   * its own API is `@Roles('admin', 'operator')` — so a `viewer` was shown a nav
   * entry that 403s on the first request it makes. A permission is also the
   * right axis rather than a role list: `ROLE_PERMISSIONS` on the backend is the
   * single place the role→capability map lives, and `automations:read` is
   * exactly the fact this gate needs (see `usePermission`, which every other
   * affordance in the app already resolves through).
   *
   * An item declaring nothing is visible to every authenticated session, which
   * is the pre-existing behaviour of all other items.
   */
  requiresPermission?: Permission;
  /**
   * Declarative ROLE gate for a single item (#3076 review IMPORTANT finding;
   * widened to an array by #3108).
   *
   * An array, not a single `Role`, because two different items need to admit
   * more than one role at once: `/duplicate-positions` is
   * admin-only (`@Roles('admin')`), while "Pack bench" needs to admit every
   * role its own API accepts (`@Roles('admin', 'operator', 'packer')` on
   * `BenchWorkController` et al.) — i.e. everyone except `viewer` — which a
   * single-value gate can't express. `packer` (#3107, ADR-071/#2413) also
   * carries a deliberately EMPTY `ROLE_PERMISSIONS` grant on the backend, so
   * no `Permission` exists to gate on for a packer-inclusive item — the only
   * axis is the role itself.
   *
   * Deliberately narrower than nothing else needs to be true here any more:
   * `isNavItemVisible` (`nav-registry.ts`) tests membership against this
   * array directly, so a value that type-checks is honoured for every
   * session it names - unlike `NavContribution.requiresRole`, which stays an
   * equality test against `'admin'` and is typed {@link GroupRoleGate}
   * accordingly.
   *
   * An item declaring nothing is visible to every authenticated session
   * (unchanged pre-existing behaviour); an item declaring both
   * `requiresPermission` and `requiresRole` must satisfy both.
   */
  requiresRole?: readonly Role[];
  /**
   * Show the item only while fulfilment routing ("OMS") is switched on
   * (#3505) — for screens that are empty by construction without it
   * (`/fulfillment`, `/bench`). Applied on top of the permission/role gates.
   *
   * Resolved through `isOmsNavItemVisible`: an `unknown` routing state (the
   * read has not answered) hides the item, while an `unreadable` one (the
   * read FAILED) shows it — a status outage must not take a screen away from
   * the operators who use it.
   */
  requiresOms?: true;
  /** Hidden until the AI assistant launches (#4549): see `shared/config/ai-ui.ts`. */
  requiresAiUi?: true;
  to: string;
  /** Top-level rows only (#4551): a submenu row is indented instead. */
  icon?: NavIconName;
  /**
   * The full page name, where `label` is a submenu's short one ("Failed" under
   * Orders). The pinned list and ⌘K show this, because the submenu that gave
   * the short label its meaning is not next to them.
   */
  title?: string;
  /**
   * The submenu's own landing page (#4551). Its parent's name links here, so
   * the row is not repeated inside the open submenu.
   */
  index?: true;
  /**
   * Set when the entry is shown but not usable: an admin area for a non-admin
   * in demo mode (#1379). The value is the tooltip saying why.
   */
  locked?: string;
}

/**
 * A submenu (#4551): a row that opens its children in place. At most one level
 * deep, so a child is always a {@link LiveNavItem}.
 */
export interface LiveNavParent {
  kind: 'parent';
  id: string;
  label: string;
  icon?: NavIconName;
  children: LiveNavItem[];
}

export type LiveNavEntry = LiveNavItem | LiveNavParent;

export function isNavParent(entry: BaseNavEntry): entry is BaseNavParent;
export function isNavParent(entry: LiveNavEntry): entry is LiveNavParent;
export function isNavParent(entry: BaseNavEntry | LiveNavEntry): boolean {
  return 'children' in entry;
}

export interface PlannedNavItem {
  label: string;
  reason?: string;
}

export interface LiveNavGroup {
  /**
   * The section a base group was built from. Lets a plugin contribution find
   * its group by a stable key instead of by the label, which now follows the
   * active language. Absent on a group a plugin contributed.
   */
  id?: AppSectionKey;
  items: LiveNavEntry[];
  kind: 'live';
  label: string;
  /** The block at the top of the menu, rendered without its heading. */
  headless?: true;
}

export interface PlannedNavGroup {
  items: PlannedNavItem[];
  kind: 'planned';
  label: string;
}

export type NavGroup = LiveNavGroup | PlannedNavGroup;

/**
 * A base nav item as the registry declares it: a page key instead of a label.
 * The label is read from `app.pages` when the nav is built, at render time, so
 * a language switch reaches it (a module-level label would stay in the
 * language the module was first loaded in).
 */
export type BaseNavItem = Omit<LiveNavItem, 'label' | 'title' | 'locked'> & {
  page: AppPageKey;
  /** A shorter label for the row inside a submenu; the page name is the default. */
  navLabel?: AppNavLabelKey;
  /**
   * An administrators' area (users, MCP tokens, AI settings). Hidden from a
   * non-admin, except in demo mode, where it shows locked so the demo still
   * advertises that it exists (#1379). Applied by `buildNavGroups`.
   */
  adminArea?: true;
};

/** A submenu as the registry declares it: its name is a section key. */
export interface BaseNavParent {
  kind: 'parent';
  section: AppSectionKey;
  icon?: NavIconName;
  children: BaseNavItem[];
}

export type BaseNavEntry = BaseNavItem | BaseNavParent;

/**
 * A base nav group as the registry declares it: a section key instead of a
 * label. A `headless` group (the top block) renders no heading; its entries
 * name their breadcrumb group themselves (see `crumbSectionOf`).
 */
export interface BaseNavGroup {
  items: BaseNavEntry[];
  kind: 'live';
  headless?: true;
  section: AppSectionKey;
}

/** What the shared visibility gates read from an item. */
export type NavItemGates = Pick<
  LiveNavItem,
  'requiresPermission' | 'requiresRole' | 'requiresOms' | 'requiresAiUi'
>;

/**
 * Route-colocated breadcrumb metadata. Each route module sets
 * `handle: { crumb: { group, page } } satisfies RouteCrumbHandle` and the
 * shell's `resolveCrumbFromMatches` walks `useMatches()` deepest-first to
 * find the active crumb.
 *
 * `group` is a section key and `page` a page key, both read from the `app`
 * namespace at render time. A plugin route that has no core page names its
 * page with `title` instead; that text belongs to the plugin and moves to the
 * plugin's own namespace in its extraction issue.
 */
export interface RouteCrumbHandle {
  crumb: { group: AppSectionKey; page: AppPageKey } | { group: AppSectionKey; title: string };
}

/**
 * Type guard for `RouteObject.handle` — React Router types `handle` as
 * `unknown`, so consumers must narrow before reading `.crumb`.
 */
export function isCrumbHandle(handle: unknown): handle is RouteCrumbHandle {
  if (!handle || typeof handle !== 'object') return false;
  const crumb = (handle as { crumb?: unknown }).crumb;
  if (!crumb || typeof crumb !== 'object') return false;
  const { group, page, title } = crumb as { group?: unknown; page?: unknown; title?: unknown };
  return typeof group === 'string' && (typeof page === 'string' || typeof title === 'string');
}
