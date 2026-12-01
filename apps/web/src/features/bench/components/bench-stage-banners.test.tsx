import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchActivityEntry } from '../api/bench-parcel.types';
import type { BenchConnectivity } from '../hooks/use-bench-reachability';
import { BenchStageBanners } from './bench-stage-banners';

const verified: BenchActivityEntry = {
  workLineId: 'l1',
  name: 'Ceramic mug',
  kind: 'verified',
  at: '2026-11-30T10:05:00Z',
  byUserId: null,
};

function mount(
  connectivity: BenchConnectivity,
  others: string[] = [],
  activity: BenchActivityEntry[] = [],
  lastWrite: { name: string; at: Date } | null = null
) {
  renderWithProviders(
    <BenchStageBanners connectivity={connectivity} activity={activity} others={others} lastWrite={lastWrite} />,
    { apiClient: createMockApiClient(), sessionAdapter: createAuthenticatedSessionAdapter() }
  );
}

describe('BenchStageBanners (#4354)', () => {
  it('should render nothing when everything is fine', () => {
    mount('ok');

    expect(screen.queryByTestId('bench-offline-banner')).toBeNull();
    expect(screen.queryByTestId('bench-collision')).toBeNull();
  });

  it('should tell a dead link from an unanswering server', () => {
    mount('link-down');
    expect(screen.getByText('No connection')).toBeInTheDocument();
  });

  it('should say the system is not answering when only the server is unreachable', () => {
    mount('server-unreachable');
    expect(screen.getByText('The system is not answering')).toBeInTheDocument();
  });

  it('should name the last saved unit', () => {
    mount('server-unreachable', [], [verified]);
    expect(screen.getByText(/Last saved unit: Ceramic mug/)).toBeInTheDocument();
  });

  it('should name the unit this client saw accepted when the activity feed has nothing', () => {
    mount('link-down', [], [], { name: 'USB-C charger', at: new Date('2026-12-01T13:34:00Z') });
    expect(screen.getByText(/Last saved unit: USB-C charger/)).toBeInTheDocument();
  });

  it('should prefer the client write over an older activity entry', () => {
    mount('link-down', [], [verified], { name: 'USB-C charger', at: new Date('2100-01-01T00:00:00Z') });
    expect(screen.getByText(/Last saved unit: USB-C charger/)).toBeInTheDocument();
    expect(screen.queryByText(/Last saved unit: Ceramic mug/)).toBeNull();
  });

  it('should show the collision banner with the other person', () => {
    mount('ok', ['P. Malinowski']);
    expect(screen.getByTestId('bench-collision').textContent).toContain('P. Malinowski');
  });
});
