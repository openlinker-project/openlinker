import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { AnalyticsDegradationBanner } from './analytics-degradation-banner';
import type { ConnectionIngestionTrust } from '../api/analytics-trust.types';

function makeEntry(overrides: Partial<ConnectionIngestionTrust> = {}): ConnectionIngestionTrust {
  return {
    connectionId: 'conn-1',
    connectionName: 'Allegro — main',
    platformType: 'allegro',
    connectionStatus: 'active',
    status: 'stalled',
    lastPollAt: '2026-08-03T14:02:00.000Z',
    lastOrderIngestedAt: null,
    connectionCreatedAt: '2026-01-01T00:00:00.000Z',
    earliestOrderDate: '2026-01-05T00:00:00.000Z',
    expectedIntervalMs: null,
    staleAfterMs: null,
    ...overrides,
  };
}

describe('AnalyticsDegradationBanner', () => {
  it('should render nothing when no connection is stalled or disconnected', () => {
    renderWithProviders(<AnalyticsDegradationBanner connections={[makeEntry({ status: 'fresh' })]} />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('should name a single stalled connection in the title and link to its sync detail', () => {
    renderWithProviders(
      <AnalyticsDegradationBanner connections={[makeEntry({ connectionId: 'conn-42' })]} />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Allegro — main has not been polled since');
    expect(screen.getByRole('link', { name: 'View sync' })).toHaveAttribute(
      'href',
      '/cursors?connectionId=conn-42'
    );
  });

  it('should summarise several degraded connections in ONE alert that links to sync progress', () => {
    renderWithProviders(
      <AnalyticsDegradationBanner
        connections={[
          makeEntry({ connectionId: 'conn-a', connectionName: 'Shop A', status: 'stalled' }),
          makeEntry({ connectionId: 'conn-b', connectionName: 'Shop B', status: 'disconnected' }),
          makeEntry({ connectionId: 'conn-c', status: 'fresh' }),
        ]}
      />
    );

    const alert = screen.getByRole('alert');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(alert).toHaveTextContent('2 connections are not syncing');
    expect(alert).toHaveTextContent('Shop A and Shop B');
    expect(screen.getByRole('link', { name: 'View sync progress' })).toHaveAttribute('href', '/cursors');
  });

  it('should name only the first three and count the rest when many are degraded', () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      makeEntry({ connectionId: `conn-${i}`, connectionName: `Shop ${i}`, status: 'stalled' })
    );
    renderWithProviders(<AnalyticsDegradationBanner connections={many} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Shop 0, Shop 1, Shop 2 and 2 more');
    expect(alert).not.toHaveTextContent('Shop 3');
  });
});
