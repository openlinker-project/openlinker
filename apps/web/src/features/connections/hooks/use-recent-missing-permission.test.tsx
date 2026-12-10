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

function diagnostics(overrides: Partial<ConnectionDiagnostics>): ConnectionDiagnostics {
  return {
    connectionId: 'c1',
    connectionName: 'Allegro',
    connectionStatus: 'active',
    lastSucceededAt: '2026-12-01T10:00:00.000Z',
    lastFailedAt: '2026-12-01T11:00:00.000Z',
    recentErrors: [REFUSED],
    recentJobs: [],
    ...overrides,
  };
}

describe('recentMissingPermissionOf', () => {
  it('should name the permission when the newest error is a refusal after the last success', () => {
    expect(recentMissingPermissionOf(diagnostics({}))).toEqual({
      label: 'Offers',
      code: 'allegro:api:sale:offers:read',
    });
  });

  it('should clear when a job succeeded after the last failure', () => {
    expect(recentMissingPermissionOf(diagnostics({ lastSucceededAt: '2026-12-01T12:00:00.000Z' }))).toBeNull();
  });

  it('should clear when there is no failure at all', () => {
    expect(recentMissingPermissionOf(diagnostics({ lastFailedAt: null }))).toBeNull();
  });

  it('should ignore an older refusal when the newest error is something else', () => {
    expect(recentMissingPermissionOf(diagnostics({ recentErrors: ['HTTP 503', REFUSED] }))).toBeNull();
  });

  it('should name the permission when nothing has ever succeeded', () => {
    expect(recentMissingPermissionOf(diagnostics({ lastSucceededAt: null }))?.label).toBe('Offers');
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
