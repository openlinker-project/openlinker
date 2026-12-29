import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import {
  bindNotificationsToUser,
  getNotificationSnapshot,
  replaceNotification,
  resetNotificationStore,
} from '../../release-center/lib/notification-store';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { PriceChangeItem } from '../api/price-changes.types';
import { PriceChangesBellEntry } from './use-price-changes-bell-entry';

const change = (overrides: Partial<PriceChangeItem>): PriceChangeItem =>
  ({
    id: 'a',
    destinationLabel: 'Allegro',
    destinationCurrency: 'PLN',
    computedOldAmount: 100,
    computedNewAmount: 110,
    deltaPct: 10,
    blockReason: null,
    needsRefresh: false,
    publishing: false,
    resolvedAt: null,
    detectedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  }) as PriceChangeItem;

function render(items: PriceChangeItem[], session?: SessionUser): void {
  renderWithProviders(<PriceChangesBellEntry />, {
    sessionAdapter: createAuthenticatedSessionAdapter(session),
    apiClient: createMockApiClient({
      priceChanges: {
        list: vi.fn().mockResolvedValue({ items, hiddenStaleCount: 0, total: items.length }),
        counts: vi.fn().mockResolvedValue({ byConnection: [], total: items.length }),
      },
    }),
  });
}

beforeEach(() => {
  window.localStorage.clear();
  resetNotificationStore();
  bindNotificationsToUser('u1');
});
afterEach(cleanup);

describe('PriceChangesBellEntry', () => {
  it('should put one entry in the bell, naming the largest change that can be published', async () => {
    render([
      change({}),
      change({
        id: 'b',
        destinationLabel: 'Erli',
        computedNewAmount: 60,
        deltaPct: -40,
        detectedAt: '2026-12-02T10:00:00.000Z',
      }),
      change({ id: 'c', deltaPct: 90, blockReason: 'currency-mismatch' }),
    ]);
    await waitFor(() => expect(getNotificationSnapshot()).toHaveLength(1));
    const [entry] = getNotificationSnapshot();
    expect(entry.title).toBe('Price changes to decide: 3');
    expect(entry.body).toMatch(/^Largest in Erli: PLN\s100\.00 → PLN\s60\.00$/);
    expect(entry.action?.to).toBe('/listings/price-changes');
    expect(entry.createdAt).toBe('2026-12-02T10:00:00.000Z');
  });

  it('should not ask someone who cannot decide', async () => {
    const viewer: SessionUser = {
      id: 'v',
      username: 'v',
      email: null,
      role: 'viewer',
      permissions: ['listings:read'],
    };
    render([change({})], viewer);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(getNotificationSnapshot()).toHaveLength(0);
  });

  it('should take the entry away once nothing waits', async () => {
    replaceNotification('price-changes', { dedupeKey: 'price-changes:old', title: 'Old' });
    render([]);
    await waitFor(() => expect(getNotificationSnapshot()).toHaveLength(0));
  });
});

describe('replaceNotification', () => {
  it('should keep one message per topic and leave other topics alone', () => {
    replaceNotification('other', { dedupeKey: 'other:1', title: 'Other' });
    replaceNotification('price-changes', { dedupeKey: 'price-changes:1', title: 'Two wait' });
    replaceNotification('price-changes', { dedupeKey: 'price-changes:1', title: 'One waits' });
    expect(getNotificationSnapshot().map((m) => m.title).sort()).toEqual(['One waits', 'Other']);
    replaceNotification('price-changes', { dedupeKey: 'price-changes:2', title: 'New batch' });
    expect(getNotificationSnapshot().map((m) => m.title).sort()).toEqual(['New batch', 'Other']);
  });

  it('should not notify listeners when nothing changed', () => {
    const draft = { dedupeKey: 'price-changes:1', title: 'Two wait' };
    replaceNotification('price-changes', draft);
    const before = getNotificationSnapshot();
    replaceNotification('price-changes', draft);
    expect(getNotificationSnapshot()).toBe(before);
  });
});
