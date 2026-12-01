/**
 * Bench topbar status (#4342)
 *
 * @module apps/web/src/features/bench/components
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { BenchReachabilityContext } from '../hooks/bench-reachability-context';
import type { BenchConnectivity } from '../hooks/use-bench-reachability';
import { BenchTopbarStatus } from './bench-topbar-status';

const USER = {
  id: 'u1',
  username: 'Marta',
  email: null,
  role: 'operator',
  permissions: [],
  analyticsConsent: true,
} as const;

function mount(staff: boolean, connectivity: BenchConnectivity = 'ok') {
  const getMetrics = vi
    .fn()
    .mockResolvedValue({
      packedToday: 23,
      packedYesterday: 20,
      toPackAllBenches: 4,
      packedTodayByViewer: 9,
    });
  const result = renderWithProviders(
    <BenchReachabilityContext.Provider
      value={{
        unreachable: connectivity !== 'ok',
        connectivity,
        reportUnreachable: () => {},
        reportReached: () => {},
      }}
    >
      <BenchTopbarStatus staff={staff} />
    </BenchReachabilityContext.Provider>,
    {
      apiClient: createMockApiClient({ bench: { getMetrics } }),
      sessionAdapter: createAuthenticatedSessionAdapter({ ...USER, permissions: [] }),
    }
  );
  return { ...result, getMetrics };
}

describe('BenchTopbarStatus (#4342)', () => {
  it('shows the install-wide count to staff', async () => {
    mount(true);
    expect(await screen.findByTestId('bench-topbar-count')).toHaveTextContent(
      'Packed today: 23'
    );
  });

  it('shows a packer only their own count, never the install-wide one (#4372)', async () => {
    mount(false);

    expect(await screen.findByTestId('bench-topbar-count-mine')).toHaveTextContent('Packed today by you: 9');
    expect(screen.queryByTestId('bench-topbar-count')).not.toBeInTheDocument();
  });

  it.each([
    ['ok', 'All working'],
    ['link-down', 'No network · scans paused'],
    ['server-unreachable', 'OpenLinker not responding · scans paused'],
  ] as const)('reads the shared reachability state %s', (state, label) => {
    mount(true, state);
    expect(screen.getByTestId('bench-connectivity')).toHaveAttribute('data-connectivity', state);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
