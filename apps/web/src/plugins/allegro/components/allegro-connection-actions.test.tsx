import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { Connection } from '../../../features/connections';
import { renderWithProviders } from '../../../test/test-utils';
import { AllegroConnectionActions } from './allegro-connection-actions';

afterEach(cleanup);

function allegro(enabledCapabilities: string[]): Connection {
  return {
    id: 'conn-allegro',
    name: 'Allegro sklep',
    platformType: 'allegro',
    status: 'active',
    config: {},
    credentialsBacked: true,
    enabledCapabilities,
    supportedCapabilities: ['OrderSource', 'OfferManager', 'ShippingProviderManager'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('AllegroConnectionActions', () => {
  it('should offer the handover protocol, with the carrier note, on a connection that ships', () => {
    renderWithProviders(<AllegroConnectionActions connection={allegro(['OrderSource', 'ShippingProviderManager'])} />);

    expect(screen.getByRole('button', { name: 'Prepare protocol' })).toBeInTheDocument();
    expect(screen.getByText(/only for DPD and DHL/)).toBeInTheDocument();
  });

  it('should render nothing on a connection used only as a sales channel', () => {
    renderWithProviders(<AllegroConnectionActions connection={allegro(['OrderSource', 'OfferManager'])} />);

    expect(screen.queryByRole('button', { name: 'Prepare protocol' })).not.toBeInTheDocument();
  });
});
