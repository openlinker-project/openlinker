/**
 * useRecentMissingPermission (#4459) - a refusal flags the connection only
 * while it is still the latest news, so the flag clears after a fix.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionDiagnostics } from '../api/connections.types';
import { recentMissingPermissionOf, useRecentMissingPermission } from './use-recent-missing-permission';

const getDiagnostics = vi.fn();

vi.mock('../../../app/api/api-client-provider', () => ({
  useApiClient: () => ({ connections: { getDiagnostics } }),
}));

const REFUSED = 'Missing permission: Offers (allegro:api:sale:offers:read)';

function job(
  jobType: string,
  status: string,
  updatedAt: string,
  lastError: string | null = null,
): ConnectionDiagnostics['recentJobs'][number] {
  return { id: `${jobType}-${updatedAt}`, jobType, status, attempts: 1, createdAt: updatedAt, updatedAt, lastError };
}

const OFFERS_REFUSED = job('marketplace.offers.sync', 'dead', '2026-12-01T11:00:00.000Z', REFUSED);

function diagnostics(overrides: Partial<ConnectionDiagnostics>): ConnectionDiagnostics {
  return {
    connectionId: 'c1',
    connectionName: 'Allegro',
    connectionStatus: 'active',
    lastSucceededAt: '2026-12-01T10:00:00.000Z',
    lastFailedAt: '2026-12-01T11:00:00.000Z',
    recentErrors: [REFUSED],
    recentJobs: [OFFERS_REFUSED],
    ...overrides,
  };
}

describe('recentMissingPermissionOf', () => {
  it('should name the permission when the newest job of a type was refused', () => {
    expect(recentMissingPermissionOf(diagnostics({}))).toEqual({
      label: 'Offers',
      code: 'allegro:api:sale:offers:read',
    });
  });

  it('should keep the flag when another job type succeeded after the refusal', () => {
    const orders = job('marketplace.orders.poll', 'succeeded', '2026-12-01T12:00:00.000Z');
    expect(recentMissingPermissionOf(diagnostics({ recentJobs: [orders, OFFERS_REFUSED] }))?.label).toBe('Offers');
  });

  it('should keep the flag when an unrelated error of another type is newer', () => {
    const outage = job('marketplace.orders.poll', 'dead', '2026-12-01T12:00:00.000Z', 'HTTP 503');
    expect(recentMissingPermissionOf(diagnostics({ recentJobs: [outage, OFFERS_REFUSED] }))?.label).toBe('Offers');
  });

  it('should clear when a later job of the same type succeeded', () => {
    const fixed = job('marketplace.offers.sync', 'succeeded', '2026-12-01T12:00:00.000Z');
    expect(recentMissingPermissionOf(diagnostics({ recentJobs: [fixed, OFFERS_REFUSED] }))).toBeNull();
  });

  it('should report nothing when no job carries a refusal', () => {
    expect(recentMissingPermissionOf(diagnostics({ recentJobs: [] }))).toBeNull();
  });

  it('should report nothing while the diagnostics are not loaded', () => {
    expect(recentMissingPermissionOf(undefined)).toBeNull();
  });
});

describe('useRecentMissingPermission', () => {
  beforeEach(() => getDiagnostics.mockReset());

  function wrapper({ children }: { children: ReactNode }): ReactNode {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }

  it('should name the permission from the connection diagnostics', async () => {
    getDiagnostics.mockResolvedValue(diagnostics({}));
    const { result } = renderHook(() => useRecentMissingPermission('c1'), { wrapper });
    await waitFor(() => expect(result.current?.code).toBe('allegro:api:sale:offers:read'));
    expect(getDiagnostics).toHaveBeenCalledWith('c1');
  });

  it('should not read the diagnostics when no connection is given', () => {
    const { result } = renderHook(() => useRecentMissingPermission(undefined), { wrapper });
    expect(result.current).toBeNull();
    expect(getDiagnostics).not.toHaveBeenCalled();
  });
});
