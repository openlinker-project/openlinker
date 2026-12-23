import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../test/test-utils';
import type { Connection } from '../../features/connections';
import { ListingsCoveragePills } from './listings-coverage-pills';

function makeConnection(overrides: Partial<Connection>): Connection {
  return {
    id: 'conn_allegro',
    name: 'My Allegro',
    platformType: 'allegro',
    status: 'active',
    config: {},
    credentialsBacked: false,
    enabledCapabilities: ['OfferManager'],
    supportedCapabilities: ['OfferManager', 'OfferCreator'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as Connection;
}

describe('ListingsCoveragePills', () => {
  afterEach(cleanup);

  it('renders one pill per provided connection, never from coverage rows alone', () => {
    // Allegro-only install: coverage carries a stray row for a connection the
    // operator does not have - it must NOT produce a pill.
    const { container } = renderWithProviders(
      <ListingsCoveragePills
        coverage={[
          { connectionId: 'conn_allegro', platformType: 'allegro', listedVariants: 2 },
          { connectionId: 'conn_ghost', platformType: 'erli', listedVariants: 1 },
        ]}
        variantCount={2}
        connections={[makeConnection({})]}
      />,
    );

    const pills = container.querySelectorAll('.coverage-pill');
    expect(pills).toHaveLength(1);
    // Sole connection of its platform: labeled by the platform display name.
    expect(screen.getByText('Allegro')).toBeInTheDocument();
    expect(screen.getByText('2/2')).toBeInTheDocument();
    expect(pills[0]).toHaveClass('coverage-pill--full');
  });

  it('renders no pill for a connection with nothing listed (#4558)', () => {
    const { container } = renderWithProviders(
      <ListingsCoveragePills coverage={[]} variantCount={3} connections={[makeConnection({})]} />,
    );

    expect(container.querySelector('.coverage-pill')).toBeNull();
  });

  it('marks partial coverage and labels by connection name with two connections of one platform', () => {
    const { container } = renderWithProviders(
      <ListingsCoveragePills
        coverage={[
          { connectionId: 'conn_a', platformType: 'allegro', listedVariants: 1 },
          { connectionId: 'conn_b', platformType: 'allegro', listedVariants: 2 },
        ]}
        variantCount={2}
        connections={[
          makeConnection({ id: 'conn_a', name: 'Allegro PL' }),
          makeConnection({ id: 'conn_b', name: 'Allegro CZ' }),
          makeConnection({ id: 'conn_c', name: 'Allegro SK' }),
        ]}
      />,
    );

    const pills = container.querySelectorAll('.coverage-pill');
    expect(pills).toHaveLength(2);
    expect(pills[0]).toHaveClass('coverage-pill--partial');
    expect(pills[1]).toHaveClass('coverage-pill--full');
    expect(screen.getByText('Allegro PL')).toBeInTheDocument();
    expect(screen.getByText('Allegro CZ')).toBeInTheDocument();
    expect(screen.queryByText('Allegro SK')).toBeNull();
  });

  it('renders nothing with zero connections', () => {
    const { container } = renderWithProviders(
      <ListingsCoveragePills
        coverage={[{ connectionId: 'x', platformType: 'allegro', listedVariants: 1 }]}
        variantCount={1}
        connections={[]}
      />,
    );

    expect(container.querySelector('.coverage-pill')).toBeNull();
  });
});

describe('ListingsCoveragePills overflow', () => {
  afterEach(cleanup);

  it('shows two pills and folds the rest behind a +N more trigger', () => {
    const connections = Array.from({ length: 6 }, (_, i) =>
      makeConnection({ id: `conn_${i}`, name: `Shop ${i}` }),
    );
    const coverage = connections.map((c) => ({ connectionId: c.id, platformType: 'allegro', listedVariants: 1 }));
    const { container } = renderWithProviders(
      <ListingsCoveragePills coverage={coverage} variantCount={2} connections={connections} />,
    );
    expect(container.querySelectorAll('.coverage-pill')).toHaveLength(2);
    expect(container.querySelector('.overflow-chips__more')).not.toBeNull();
  });
});
