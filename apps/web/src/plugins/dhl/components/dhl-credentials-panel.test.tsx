/**
 * DhlCredentialsPanel tests
 *
 * The rotate flow sends DHL's `{ username, password }` pair and tells the
 * operator the username is the API key name, not the panel login.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../../../features/connections';
import { DhlCredentialsPanel } from './dhl-credentials-panel';

afterEach(cleanup);

const dhlConnection = (overrides: Partial<Connection> = {}): Connection => ({
  ...sampleConnection,
  id: 'conn-dhl',
  platformType: 'dhl',
  name: 'DHL Parcel',
  adapterKey: 'dhl.parcel.webapi2.v1',
  config: {},
  supportedCapabilities: ['ShippingProviderManager'],
  enabledCapabilities: ['ShippingProviderManager'],
  ...overrides,
});

describe('DhlCredentialsPanel', () => {
  it('should keep Save disabled until both the API key name and password are filled', () => {
    renderWithProviders(<DhlCredentialsPanel connection={dhlConnection()} />);

    fireEvent.click(screen.getByText('Rotate credentials'));
    const save = screen.getByText('Save credentials').closest('button');
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('New API key name'), {
      target: { value: 'OPENLINKER_test' },
    });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('New password'), { target: { value: 'secret' } });
    expect(save).toBeEnabled();
  });

  it('should say the username is the API key name, not the panel login', () => {
    renderWithProviders(<DhlCredentialsPanel connection={dhlConnection()} />);

    fireEvent.click(screen.getByText('Rotate credentials'));

    expect(screen.getByText(/not your panel login email/i)).toBeInTheDocument();
  });

  it('should send the username and password pair when saved', async () => {
    const updateCredentials = vi.fn().mockResolvedValue(undefined);
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    renderWithProviders(<DhlCredentialsPanel connection={dhlConnection()} />, { apiClient });

    fireEvent.click(screen.getByText('Rotate credentials'));
    fireEvent.change(screen.getByPlaceholderText('New API key name'), {
      target: { value: ' OPENLINKER_test ' },
    });
    fireEvent.change(screen.getByPlaceholderText('New password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByText('Save credentials'));

    await waitFor(() =>
      expect(updateCredentials).toHaveBeenCalledWith('conn-dhl', {
        username: 'OPENLINKER_test',
        password: 'secret',
      }),
    );
  });

  it('should render a read-only affordance when credentials are not db-backed', () => {
    renderWithProviders(<DhlCredentialsPanel connection={dhlConnection({ credentialsBacked: false })} />);

    expect(screen.getByDisplayValue(/Environment variable/i)).toBeInTheDocument();
    expect(screen.queryByText('Rotate credentials')).toBeNull();
  });
});
