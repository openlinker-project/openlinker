/**
 * Tests for replacing the InPost application keys of a connection.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREDENTIALS_FOCUS_STATE, type Connection } from '../../../features/connections';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { VonHalskyCredentialsPanel } from './inpost-vonhalsky-credentials-panel';

afterEach(cleanup);

const connection = (overrides: Partial<Connection> = {}): Connection => ({
  ...sampleConnection,
  id: 'conn-vh',
  platformType: 'inpost-vonhalsky',
  ...overrides,
});

function fill(): void {
  fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: ' new-id ' } });
  fireEvent.change(screen.getByLabelText('Client secret'), { target: { value: ' new-secret ' } });
}

describe('VonHalskyCredentialsPanel', () => {
  it('should ask for both keys and send them trimmed', async () => {
    const updateCredentials = vi.fn().mockResolvedValue(undefined);
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    renderWithProviders(<VonHalskyCredentialsPanel connection={connection()} />, { apiClient });

    fireEvent.click(screen.getByRole('button', { name: 'Replace the keys' }));
    const save = screen.getByRole('button', { name: 'Save the keys' });
    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'new-id' } });
    expect(save).toBeDisabled();
    fill();
    fireEvent.click(save);

    await waitFor(() =>
      expect(updateCredentials).toHaveBeenCalledWith('conn-vh', {
        clientId: 'new-id',
        clientSecret: 'new-secret',
      }),
    );
    expect(await screen.findByRole('button', { name: 'Replace the keys' })).toHaveFocus();
  });

  it('should give focus back to the button on cancel, and take none on load', () => {
    renderWithProviders(<VonHalskyCredentialsPanel connection={connection()} />);
    const replace = (): HTMLElement => screen.getByRole('button', { name: 'Replace the keys' });
    expect(replace()).not.toHaveFocus();
    fireEvent.click(replace());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(replace()).toHaveFocus();
  });

  it('should keep the typed keys when the save fails', async () => {
    const updateCredentials = vi.fn().mockRejectedValue(new Error('boom'));
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    renderWithProviders(<VonHalskyCredentialsPanel connection={connection()} />, { apiClient });

    fireEvent.click(screen.getByRole('button', { name: 'Replace the keys' }));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Save the keys' }));

    expect(await screen.findByText('The keys were not saved')).toBeInTheDocument();
    expect(screen.getByLabelText('Client ID')).toHaveValue(' new-id ');
  });

  it('should open with the caret in the first field when a link asks for it', () => {
    renderWithProviders(<VonHalskyCredentialsPanel connection={connection()} />, {
      routeState: CREDENTIALS_FOCUS_STATE,
    });
    expect(screen.getByLabelText('Client ID')).toHaveFocus();
  });

  it('should be read-only when the keys come from the server configuration', () => {
    renderWithProviders(<VonHalskyCredentialsPanel connection={connection({ credentialsBacked: false })} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
