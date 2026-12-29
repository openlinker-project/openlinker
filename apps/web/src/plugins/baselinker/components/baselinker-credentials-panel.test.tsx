/**
 * BaselinkerCredentialsPanel tests (#4709)
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '../../../features/connections';
import {
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { BaselinkerCredentialsPanel } from './baselinker-credentials-panel';

afterEach(cleanup);

const connection = (overrides: Partial<Connection> = {}): Connection => ({
  ...sampleConnection,
  id: 'conn-base',
  platformType: 'baselinker',
  ...overrides,
});

describe('BaselinkerCredentialsPanel', () => {
  it('should send only the trimmed token and close', async () => {
    const updateCredentials = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<BaselinkerCredentialsPanel connection={connection()} />, {
      apiClient: createMockApiClient({ connections: { updateCredentials } }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Replace token' }));
    expect(screen.getByRole('button', { name: 'Save token' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('New API token'), { target: { value: ' new-token ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

    await waitFor(() =>
      expect(updateCredentials).toHaveBeenCalledWith('conn-base', { token: 'new-token' })
    );
    expect(await screen.findByRole('button', { name: 'Replace token' })).toBeInTheDocument();
  });

  it('should keep the value when the save fails, so it can be sent again', async () => {
    renderWithProviders(<BaselinkerCredentialsPanel connection={connection()} />, {
      apiClient: createMockApiClient({
        connections: { updateCredentials: vi.fn().mockRejectedValue(new Error('offline')) },
      }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Replace token' }));
    fireEvent.change(screen.getByLabelText('New API token'), { target: { value: 'new-token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('New API token')).toHaveValue('new-token');
  });

  it('should be read-only when the token is set on the server', () => {
    renderWithProviders(
      <BaselinkerCredentialsPanel connection={connection({ credentialsBacked: false })} />
    );

    expect(screen.getByDisplayValue(/Set on the server/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Replace token' })).toBeNull();
  });
});
