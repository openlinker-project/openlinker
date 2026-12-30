import { describe, expect, it } from 'vitest';
import type { ReleaseShowcaseContext, ReleaseShowcaseEntry } from '../catalog/release-step.types';
import type { ReleaseState } from '../api/release-state.types';
import {
  buildReleaseNotifications,
  buildShowcaseInstances,
  showcaseItemKey,
  showcaseSeenOf,
  showcaseTally,
  summarizeBell,
} from './release-notifications';
import { RELEASE_SHOWCASES } from '../catalog/release-showcases';
import { RELEASE_STEPS } from '../catalog/release-steps';

const showcase = (id: string, introducedIn: string, stops: number): ReleaseShowcaseEntry => ({
  id,
  introducedIn,
  appliesWhen: () => true,
  stops: Array.from({ length: stops }, () => ({ routePattern: 'orders', target: 't' })),
});

const ALL: ReleaseShowcaseContext = { oms: 'on', role: 'admin', can: () => true };

const emptyState: ReleaseState = { enabled: true, cursor: null, user: [], installation: [] };
const seenState = (key: string): ReleaseState => ({
  ...emptyState,
  user: [
    { itemKey: key, scope: 'user', status: 'archived', doneVia: null, snoozedUntil: null, updatedAt: '', actedByUserId: null },
  ],
});

describe('showcase items', () => {
  it('should hide a showcase newer than the running build', () => {
    const list = buildShowcaseInstances([showcase('a', '0.20.0', 2), showcase('b', '0.21.0', 1)], '0.20.1', ALL);
    expect(list.map((i) => i.itemKey)).toEqual([showcaseItemKey('a')]);
  });

  it('should read a showcase as seen only from the archived user row', () => {
    expect(showcaseSeenOf(emptyState, 'showcase-a')).toBe(false);
    expect(showcaseSeenOf(seenState('showcase-a'), 'showcase-a')).toBe(true);
  });

  it('should count stops of seen showcases in the tally', () => {
    const list = buildShowcaseInstances([showcase('a', '0.20.0', 3), showcase('b', '0.20.0', 2)], '0.20.1', ALL);
    expect(showcaseTally(list, seenState('showcase-a'))).toEqual({ viewed: 3, total: 5 });
  });

  it('should give a showcase-only release a notification without steps and no bell count', () => {
    const list = buildShowcaseInstances([showcase('a', '0.20.0', 3)], '0.20.1', ALL);
    const notifications = buildReleaseNotifications([], [], '0.20.1', list);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].stepKeys).toEqual([]);
    expect(notifications[0].showcaseKeys).toEqual(['showcase-a']);
    expect(summarizeBell([], emptyState, 0)).toMatchObject({ count: 0, showDot: false });
  });
});

describe('v0.22.0 showcases per session', () => {
  const PERMS: Record<string, readonly string[]> = {
    admin: ['bench:read', 'automations:read', 'orders:read', 'connections:read'],
    operator: ['bench:read', 'automations:read', 'orders:read', 'connections:read'],
    viewer: ['bench:read', 'orders:read', 'connections:read'],
    packer: ['bench:read'],
  };
  const ids = (role: string, oms: ReleaseShowcaseContext['oms']): string[] =>
    buildShowcaseInstances(RELEASE_SHOWCASES, '0.22.0', {
      oms,
      role,
      can: (permission) => PERMS[role].includes(permission),
    })
      .filter((instance) => instance.showcase.introducedIn === '0.22.0')
      .map((instance) => instance.showcase.id);

  it('should offer an admin the place to turn packing on when it is off', () => {
    expect(ids('admin', 'off')).toEqual(['pack-bench-setup', 'automations-index', 'order-shipping-tab']);
  });

  it('should walk the bench and the packing rules once packing is on', () => {
    expect(ids('admin', 'on')).toEqual(['pack-bench-view', 'automations-index', 'order-shipping-tab', 'packing-rules']);
    expect(ids('viewer', 'on')).toEqual(['pack-bench-view', 'order-shipping-tab', 'packing-rules']);
  });

  it('should hide both bench guides while the packing state is not known', () => {
    expect(ids('admin', 'unknown')).toEqual(['automations-index', 'order-shipping-tab']);
    expect(ids('admin', 'unreadable')).toEqual(['automations-index', 'order-shipping-tab']);
  });

  it('should offer a packer nothing and a viewer no setup', () => {
    expect(ids('packer', 'on')).toEqual([]);
    expect(ids('viewer', 'off')).toEqual(['order-shipping-tab']);
  });
});

describe('v0.23.0 showcases per session', () => {
  const ids = (permissions: readonly string[]): string[] =>
    buildShowcaseInstances(RELEASE_SHOWCASES, '0.23.0', {
      oms: 'off',
      role: 'viewer',
      can: (permission) => permissions.includes(permission),
    })
      .filter((instance) => instance.showcase.introducedIn === '0.23.0')
      .map((instance) => instance.showcase.id);

  it('should walk the sales documents page for a role that reads invoices', () => {
    expect(ids(['invoices:read'])).toEqual(['sales-documents-per-channel']);
  });

  it('should offer it to nobody who cannot read invoices', () => {
    expect(ids(['bench:read'])).toEqual([]);
  });
});

describe('v0.26.0 showcases per session', () => {
  const ids = (permissions: readonly string[], role = 'viewer', oms: 'on' | 'off' = 'off'): string[] =>
    buildShowcaseInstances(RELEASE_SHOWCASES, '0.26.0', {
      oms,
      role,
      can: (permission) => permissions.includes(permission),
    })
      .filter((instance) => instance.showcase.introducedIn === '0.26.0')
      .map((instance) => instance.showcase.id);

  it('should show the sales spaces to a reader and how to add connections only to somebody who may', () => {
    expect(ids(['connections:read'])).toEqual(['sales-spaces']);
    expect(ids(['connections:read', 'connections:write'])).toEqual(['sales-spaces', 'add-connections']);
    expect(ids(['bench:read'])).toEqual([]);
  });

  it('should tell an admin what a packer sees only where OpenLinker packs', () => {
    expect(ids([], 'admin', 'on')).toEqual(['packer-view', 'buyer-blocklist']);
    expect(ids([], 'admin')).toEqual(['buyer-blocklist']);
    expect(ids(['orders:read', 'listings:read'], 'operator', 'on')).toEqual(['order-status', 'price-changes']);
  });
});

describe('v0.26.0 setup steps', () => {
  const applies = (id: string, platformType: string, config: Record<string, unknown>): boolean | undefined =>
    RELEASE_STEPS.find((step) => step.id === id)?.appliesWhen({
      connection: { id: 'c1', platformType, capabilities: ['OrderSource'], config },
      unassignedCarrierMethods: null,
      omsRouting: 'off',
    });

  it('should ask only the installations that have something to do', () => {
    const bankAccount = { id: '1' };
    expect(applies('infakt-bank-account', 'infakt', { bankAccount })).toBe(true);
    expect(applies('infakt-bank-account', 'infakt', { bankAccount, defaultPaymentMethod: 'transfer' })).toBe(false);
    expect(applies('infakt-bank-account', 'infakt', {})).toBe(false);
    expect(applies('prestashop-module', 'prestashop', {})).toBe(true);
    expect(applies('prestashop-module', 'woocommerce', {})).toBe(false);
  });
});
