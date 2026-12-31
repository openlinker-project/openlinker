/**
 * nav-registry — Unit Tests
 *
 * Covers the variant-F structure (#4551) and the gate matrix of
 * `buildNavGroups`: per-item permission, role and routing gates, the
 * admin-area rule (hidden for a non-admin, locked in demo mode, #1379),
 * dropping an emptied submenu and collapsing a submenu of one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BASE_NAV_GROUPS,
  baseNavLeaves,
  buildNavGroups,
  crumbSectionOf,
  isAttentionCount,
  isNavItemVisible,
  isOmsNavItemVisible,
  navLeafAccess,
  navRoleOf,
  sessionNeedsOmsRouting,
  type BuildNavGroupsInput,
} from './nav-registry';
import { isNavParent, RoleValues } from './nav-registry.types';
import type { LiveNavItem, LiveNavParent, NavGroup } from './nav-registry.types';
import type { OmsRoutingState } from '../features/fulfillment-authority';
import { navDemoRestrictedMessage } from '../shared/config/demo-mode';
import { ANONYMOUS_SESSION, PermissionValues } from '../shared/auth/session.types';
import type { Session } from '../shared/auth/session.types';

// These tests cover the AI surfaces as they render once the assistant launches;
// the withheld default has its own cases (#4549).
beforeEach(() => {
  vi.stubEnv('VITE_OL_AI_UI_ENABLED', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const ADMIN: BuildNavGroupsInput = {
  isAdmin: true,
  demoMode: false,
  role: 'admin',
  permissions: [...PermissionValues],
  omsRouting: 'on',
};

/** Every leaf the session gets, usable or locked, in menu order. */
function leavesOf(groups: NavGroup[]): LiveNavItem[] {
  return groups.flatMap((group) =>
    group.kind === 'live'
      ? group.items.flatMap((entry) => (isNavParent(entry) ? entry.children : [entry]))
      : []
  );
}

/** Page names of the leaves a session can open (locked ones excluded). */
function openTitles(input: BuildNavGroupsInput): string[] {
  return leavesOf(buildNavGroups(input))
    .filter((item) => item.locked === undefined)
    .map((item) => item.title ?? item.label);
}

function findParent(groups: NavGroup[], id: string): LiveNavParent | undefined {
  for (const group of groups) {
    if (group.kind !== 'live') continue;
    for (const entry of group.items) if (isNavParent(entry) && entry.id === id) return entry;
  }
  return undefined;
}

describe('buildNavGroups', () => {
  it.each([
    ['an admin', ADMIN],
    ['a demo non-admin', { ...ADMIN, isAdmin: false, role: 'operator', demoMode: true }],
  ])('hides the AI pages from %s, locked rows included, while withheld (#4549)', (_who, input) => {
    vi.stubEnv('VITE_OL_AI_UI_ENABLED', '');
    const targets = leavesOf(buildNavGroups(input)).map((item) => item.to);
    expect(targets.filter((to) => to.startsWith('/ai/'))).toEqual([]);
    expect(targets).toContain('/settings/mcp-tokens');
  });

  describe('structure (#4551)', () => {
    it('renders the variant-F groups in order, the first one headless', () => {
      const groups = buildNavGroups(ADMIN);
      expect(groups.map((g) => g.label)).toEqual([
        'Start',
        'Sales',
        'Catalog',
        'Warehouse & shipping',
        'Administration',
      ]);
      expect(groups[0].kind === 'live' && groups[0].headless).toBe(true);
      expect(groups.slice(1).every((g) => g.kind === 'live' && !g.headless)).toBe(true);
    });

    it('lists each group as the design names it, submenus with their children', () => {
      const groups = buildNavGroups(ADMIN);
      const shape = groups.map((group) =>
        group.kind === 'live'
          ? group.items.map((entry) =>
              isNavParent(entry)
                ? `${entry.label} > ${entry.children.map((c) => c.label).join(', ')}`
                : entry.label
            )
          : []
      );
      expect(shape).toEqual([
        ['Start', 'Analytics > Analytics, Gift cost'],
        [
          'Orders > Orders, Failed, At risk, Messages',
          'Returns > Returns, Receive returns',
          'Customers',
          'Sales documents',
        ],
        ['Products > Products, Cost prices, Bundles', 'Listings > Listings, Price changes', 'Promotions'],
        ['Fulfilment', 'Pack bench', 'Shipments > Shipments, Courier pickup', 'Stock movements'],
        [
          'Automations > Automations, Run history',
          'Connections > Connections, Available integrations, System health',
          'Diagnostics > Background jobs, Webhooks, Sync progress, Duplicate stock',
          'Settings > Settings, Users, MCP tokens, Prompt templates, Provider settings',
          'Help',
        ],
      ]);
    });

    it('marks each submenu landing page as its index, first among the children', () => {
      for (const id of [
        'analytics',
        'automations',
        'orders',
        'products',
        'connections',
        'settings',
      ]) {
        const parent = findParent(buildNavGroups(ADMIN), id);
        expect(parent?.children[0].index).toBe(true);
        expect(parent?.children.filter((c) => c.index)).toHaveLength(1);
      }
      // Diagnostics has no page of its own, so its row only toggles.
      expect(findParent(buildNavGroups(ADMIN), 'diagnostics')?.children.some((c) => c.index)).toBe(
        false
      );
    });

    it('keeps the full page name as the title of a short submenu label', () => {
      const failed = findParent(buildNavGroups(ADMIN), 'orders')?.children[1];
      expect(failed).toMatchObject({
        label: 'Failed',
        title: 'Failed orders',
        to: '/orders/failed',
      });
    });

    it('puts icons on top-level rows only', () => {
      for (const group of buildNavGroups(ADMIN)) {
        if (group.kind !== 'live') continue;
        for (const entry of group.items) {
          expect(entry.icon).toBeDefined();
          if (isNavParent(entry))
            expect(entry.children.every((c) => c.icon === undefined)).toBe(true);
        }
      }
    });

    it('leaves What’s new out of the menu: it lives under the bell', () => {
      expect(baseNavLeaves().some(({ item }) => item.to === '/whats-new')).toBe(false);
    });

    it('declares every address once', () => {
      const targets = baseNavLeaves().map(({ item }) => item.to);
      expect(new Set(targets).size).toBe(targets.length);
    });
  });

  describe('admin areas (#1379)', () => {
    const ADMIN_AREAS = ['Users', 'MCP tokens', 'Prompt templates', 'Provider settings'];

    it('hides them from a non-admin in normal mode, and Settings becomes a plain row', () => {
      const groups = buildNavGroups({ isAdmin: false, demoMode: false, role: 'operator' });
      const titles = leavesOf(groups).map((item) => item.title);
      for (const title of ADMIN_AREAS) expect(titles).not.toContain(title);
      expect(findParent(groups, 'settings')).toBeUndefined();
      const admin = groups.find((g) => g.label === 'Administration');
      // Settings is a plain row; Help (#4563) follows it as the group's last entry.
      const settings =
        admin?.kind === 'live'
          ? admin.items.find((item) => 'to' in item && item.to === '/settings')
          : undefined;
      expect(settings).toMatchObject({ label: 'Settings', to: '/settings', icon: 'settings' });
    });

    it('shows them locked to a non-admin in demo mode, with the demo reason', () => {
      const groups = buildNavGroups({ isAdmin: false, demoMode: true, role: 'viewer' });
      const settings = findParent(groups, 'settings');
      const locked = settings?.children.filter((c) => c.locked !== undefined) ?? [];
      expect(locked.map((c) => c.title)).toEqual(ADMIN_AREAS);
      expect(locked.every((c) => c.locked === navDemoRestrictedMessage())).toBe(true);
      expect(openTitles({ isAdmin: false, demoMode: true, role: 'viewer' })).not.toContain('Users');
    });

    it('keeps them live for an admin, in demo mode too', () => {
      for (const demoMode of [false, true]) {
        const titles = openTitles({ ...ADMIN, demoMode });
        for (const title of ADMIN_AREAS) expect(titles).toContain(title);
      }
    });
  });

  describe('per-item requiresRole gate (#3076)', () => {
    it('hides "Duplicate stock positions" from a non-admin and keeps its siblings', () => {
      const titles = openTitles({ isAdmin: false, demoMode: false, role: 'operator' });
      expect(titles).not.toContain('Duplicate stock positions');
      expect(titles).toEqual(expect.arrayContaining(['Jobs & Logs', 'Webhooks', 'Sync progress']));
    });

    it('shows it to an admin, and hides it rather than locking it in demo mode', () => {
      expect(openTitles(ADMIN)).toContain('Duplicate stock positions');
      const demo = leavesOf(buildNavGroups({ isAdmin: false, demoMode: true, role: 'viewer' }));
      expect(demo.map((item) => item.title)).not.toContain('Duplicate stock positions');
    });
  });

  describe('per-item requiresOms gate (#3505)', () => {
    const operatorTitles = (omsRouting?: OmsRoutingState): string[] =>
      openTitles({
        isAdmin: false,
        demoMode: false,
        role: 'operator',
        permissions: [
          'orders:read',
          'orders:write',
          'fulfillment:read',
          'bench:write',
          'bench:read',
        ],
        omsRouting,
      });

    it('should show Fulfilment and Pack bench when routing is on', () => {
      expect(operatorTitles('on')).toEqual(expect.arrayContaining(['Fulfilment', 'Pack bench']));
    });

    it('should show Fulfilment, and not Pack bench, to a viewer when routing is on (#3736)', () => {
      const titles = openTitles({
        isAdmin: false,
        demoMode: false,
        role: 'viewer',
        permissions: ['orders:read', 'fulfillment:read'],
        omsRouting: 'on',
      });
      expect(titles).toContain('Fulfilment');
      expect(titles).not.toContain('Pack bench');
    });

    it('should hide Fulfilment and Pack bench when routing is off', () => {
      const titles = operatorTitles('off');
      expect(titles).not.toContain('Fulfilment');
      expect(titles).not.toContain('Pack bench');
      expect(titles).toContain('Orders');
    });

    it('should hide them while the routing state is unknown, including by default', () => {
      expect(operatorTitles('unknown')).not.toContain('Fulfilment');
      expect(operatorTitles()).not.toContain('Pack bench');
    });

    it('should show them when the routing state could not be read', () => {
      expect(operatorTitles('unreadable')).toEqual(
        expect.arrayContaining(['Fulfilment', 'Pack bench'])
      );
    });

    it('should still apply the permission gate when routing is on', () => {
      const titles = openTitles({
        isAdmin: false,
        demoMode: false,
        role: 'operator',
        permissions: ['orders:read'],
        omsRouting: 'on',
      });
      expect(titles).not.toContain('Fulfilment');
    });
  });

  describe('submenus emptied or thinned by gates', () => {
    it('drops a submenu whose children are all gated away', () => {
      // A viewer holds no `automations:read`, so both automation pages go.
      const groups = buildNavGroups({ isAdmin: false, demoMode: false, role: 'viewer' });
      expect(findParent(groups, 'automations')).toBeUndefined();
      expect(openTitles({ isAdmin: false, demoMode: false, role: 'viewer' })).not.toContain(
        'Automations'
      );
    });

    it('drops a group whose every entry is gated away', () => {
      // A packer can open no page of the top block.
      const groups = buildNavGroups({
        isAdmin: false,
        demoMode: false,
        role: 'packer',
        permissions: ['bench:write', 'bench:read'],
        omsRouting: 'on',
      });
      expect(groups.map((g) => g.label)).not.toContain('Start');
    });
  });

  describe('packer role (#3107)', () => {
    it('is a member of RoleValues', () => {
      expect(RoleValues).toContain('packer');
    });
  });

  // #3439/#3734 - "Pack bench" follows `bench:read`.
  describe('"Pack bench" permission gate (#3439)', () => {
    it.each(['admin', 'operator', 'packer', 'viewer'])(
      'is visible to a %s session holding bench:read',
      (role) => {
        const titles = openTitles({
          isAdmin: role === 'admin',
          demoMode: false,
          omsRouting: 'on',
          role,
          permissions: ['bench:read'],
        });
        expect(titles).toContain('Pack bench');
      }
    );

    it('is hidden from a session holding no bench:read', () => {
      const titles = openTitles({
        isAdmin: false,
        demoMode: false,
        omsRouting: 'on',
        role: 'viewer',
      });
      expect(titles).not.toContain('Pack bench');
      // Its siblings are unaffected.
      expect(titles).toEqual(expect.arrayContaining(['Orders', 'Shipments']));
    });

    it('is hidden when no permissions are known yet (session not resolved)', () => {
      expect(openTitles({ isAdmin: false, demoMode: false })).not.toContain('Pack bench');
    });
  });

  // #3221 - entries whose primary read 403s a packer are hidden from it.
  describe('packer role-gated entries (#3221)', () => {
    const PACKER = {
      isAdmin: false,
      demoMode: false,
      omsRouting: 'on',
      role: 'packer',
      permissions: ['bench:write', 'bench:read'],
    } as const satisfies BuildNavGroupsInput;

    it('sees exactly the unblocked entries', () => {
      expect(openTitles(PACKER)).toEqual([
        'Returns',
        // The packer is granted the receive routes (#4624), so the receiving screen is open to it.
        'Receive returns',
        'Products',
        'Bundles',
        'Listings',
        'Pack bench',
        'Shipments',
        'Courier pickup',
        'Connections',
        'Available integrations',
        'Jobs & Logs',
        'Webhooks',
        'Sync progress',
        'Settings',
        'Help',
      ]);
    });

    it.each([
      'Analytics',
      'Gift cost',
      'System health',
      'Orders',
      'Failed orders',
      'Dispatch risk',
      'Customers',
      'Sales documents',
      'Cost prices',
      'Promotions',
      'Stock movements',
    ])('%s is visible to admin, operator and viewer', (title) => {
      for (const role of ['admin', 'operator', 'viewer']) {
        expect(openTitles({ isAdmin: role === 'admin', demoMode: false, role })).toContain(title);
      }
    });
  });

  describe('navRoleOf', () => {
    const authenticated = (role: string): Session => ({
      status: 'authenticated',
      accessToken: 'token',
      user: { id: 'u1', username: 'u', email: null, role, permissions: [] },
    });

    it('returns the role of an authenticated session', () => {
      expect(navRoleOf(authenticated('packer'))).toBe('packer');
    });

    // The provider starts at ANONYMOUS_SESSION, so "not resolved yet" reaches
    // `isNavItemVisible` as `undefined` and fails CLOSED.
    it('returns undefined for the anonymous session the provider starts at', () => {
      expect(navRoleOf(ANONYMOUS_SESSION)).toBeUndefined();
      expect(
        isNavItemVisible({ requiresRole: ['packer'] }, { role: navRoleOf(ANONYMOUS_SESSION) })
      ).toBe(false);
    });

    it('returns undefined when an authenticated session carries no user', () => {
      expect(navRoleOf({ status: 'authenticated', accessToken: 't', user: null })).toBeUndefined();
    });
  });

  describe('isNavItemVisible', () => {
    const item = { requiresRole: ['admin', 'operator', 'packer'] } as const;

    it('is visible when the role matches', () => {
      expect(isNavItemVisible(item, { role: 'packer' })).toBe(true);
    });

    it('is hidden when the role does not match, or none is supplied', () => {
      expect(isNavItemVisible(item, { role: 'viewer' })).toBe(false);
      expect(isNavItemVisible(item, {})).toBe(false);
    });

    it('an item declaring neither gate is always visible', () => {
      expect(isNavItemVisible({}, {})).toBe(true);
    });

    it('an item declaring both gates must satisfy both', () => {
      const both = { requiresPermission: 'automations:read', requiresRole: ['admin'] } as const;
      expect(isNavItemVisible(both, { permissions: ['automations:read'], role: 'operator' })).toBe(
        false
      );
      expect(isNavItemVisible(both, { permissions: [], role: 'admin' })).toBe(false);
      expect(isNavItemVisible(both, { permissions: ['automations:read'], role: 'admin' })).toBe(
        true
      );
    });
  });

  describe('navLeafAccess', () => {
    const users = { to: '/users', page: 'users', adminArea: true } as const;
    const base = { permissions: [], omsRouting: 'off' } as const;

    it('locks an admin area for a non-admin in demo mode, and hides it otherwise', () => {
      expect(navLeafAccess(users, { ...base, isAdmin: false, demoMode: true })).toBe('locked');
      expect(navLeafAccess(users, { ...base, isAdmin: false, demoMode: false })).toBe('hidden');
      expect(navLeafAccess(users, { ...base, isAdmin: true, demoMode: true })).toBe('open');
    });

    it('hides a gated entry before considering the lock', () => {
      const gated = { ...users, requiresRole: ['admin'] } as const;
      expect(
        navLeafAccess(gated, { ...base, isAdmin: false, demoMode: true, role: 'viewer' })
      ).toBe('hidden');
    });
  });

  describe('isOmsNavItemVisible', () => {
    it.each<[OmsRoutingState, boolean]>([
      ['on', true],
      ['unreadable', true],
      ['off', false],
      ['unknown', false],
    ])('should resolve a requiresOms item to %s → %s', (state, visible) => {
      expect(isOmsNavItemVisible({ requiresOms: true }, state)).toBe(visible);
    });

    it('should never hide an item that does not require OMS', () => {
      expect(isOmsNavItemVisible({}, 'off')).toBe(true);
    });
  });

  describe('sessionNeedsOmsRouting', () => {
    it('should need the routing state for a session that can see a routing-gated entry', () => {
      expect(
        sessionNeedsOmsRouting(['orders:read', 'orders:write', 'fulfillment:read'], 'operator')
      ).toBe(true);
      expect(sessionNeedsOmsRouting(['bench:read'], 'operator')).toBe(true);
    });

    it('should not need it for a session that cannot see any routing-gated entry', () => {
      expect(sessionNeedsOmsRouting(['orders:read'], 'viewer')).toBe(false);
      expect(sessionNeedsOmsRouting()).toBe(false);
    });
  });

  describe('crumbSectionOf', () => {
    const sectionOf = (to: string): string | undefined => {
      const ref = baseNavLeaves().find(({ item }) => item.to === to);
      return ref ? crumbSectionOf(ref) : undefined;
    };

    it('uses the group heading for a page under a headed group', () => {
      expect(sectionOf('/orders/failed')).toBe('sales');
      expect(sectionOf('/settings/mcp-tokens')).toBe('administration');
      expect(sectionOf('/automations/activity')).toBe('administration');
    });

    it('uses the submenu, else the block itself, under the headless top block', () => {
      expect(sectionOf('/analytics/gifts')).toBe('analytics');
      expect(sectionOf('/')).toBe('start');
    });
  });

  it('treats only the attention counts as attention, never totals', () => {
    expect(
      ['jobsFailed', 'webhooksFailed', 'failedOrders', 'dispatchRisk'].every((k) =>
        isAttentionCount(k as never)
      )
    ).toBe(true);
    expect(
      ['orders', 'customers', 'listings', 'connections'].some((k) => isAttentionCount(k as never))
    ).toBe(false);
  });

  it('exports the base groups the sidebar and ⌘K both walk', () => {
    expect(BASE_NAV_GROUPS.length).toBe(5);
  });
});
