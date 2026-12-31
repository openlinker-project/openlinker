import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import type { Connection } from '../api/connections.types';
import { ChannelWritesSection } from './channel-writes-section';

const channel = (overrides: Partial<Connection> = {}): Connection => ({
  ...sampleConnection,
  supportedCapabilities: ['OfferManager', 'OrderSource'],
  enabledCapabilities: ['OfferManager', 'OrderSource'],
  ...overrides,
});

describe('ChannelWritesSection (#4775)', () => {
  afterEach(cleanup);

  it('should show both switches on when the API says nothing (an older API always sent)', () => {
    renderWithProviders(<ChannelWritesSection connection={channel()} />);

    expect(screen.getByTestId('channel-writes-sendStock')).toBeChecked();
    expect(screen.getByTestId('channel-writes-sendPrices')).toBeChecked();
    expect(screen.getByText('OpenLinker sends stock to this channel.')).toBeInTheDocument();
  });

  it('should say what an off switch means', () => {
    renderWithProviders(
      <ChannelWritesSection connection={channel({ sendsStock: false, sendsPrices: true })} />
    );

    expect(screen.getByTestId('channel-writes-sendStock')).not.toBeChecked();
    expect(screen.getByText(/OpenLinker sends no stock to this channel/)).toBeInTheDocument();
  });

  it('should render nothing for a connection that takes neither stock nor prices', () => {
    renderWithProviders(
      <ChannelWritesSection
        connection={channel({ supportedCapabilities: ['OrderSource'], enabledCapabilities: ['OrderSource'] })}
      />
    );

    expect(screen.queryByTestId('channel-writes-section')).not.toBeInTheDocument();
  });

  it('should save only its own key through configPatch', async () => {
    const update = vi.fn().mockResolvedValue({ ...sampleConnection });
    const apiClient = createMockApiClient({ connections: { update } });
    const connection = channel();
    renderWithProviders(<ChannelWritesSection connection={connection} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const stock = screen.getByTestId('channel-writes-sendStock');
    await waitFor(() => expect(stock).toBeEnabled());
    fireEvent.click(stock);

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(connection.id, { configPatch: { sendStock: false } })
    );
  });
});
