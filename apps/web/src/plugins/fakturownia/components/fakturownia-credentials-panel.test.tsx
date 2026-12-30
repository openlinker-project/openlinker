import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import {
  createMockApiClient,
  findToastTitle,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { FakturowniaCredentialsPanel } from './fakturownia-credentials-panel';

const connection = { ...sampleConnection, platformType: 'fakturownia' };

function openForm(updateCredentials = vi.fn().mockResolvedValue(undefined)): typeof updateCredentials {
  const apiClient = createMockApiClient({ connections: { updateCredentials } });
  renderWithProviders(<FakturowniaCredentialsPanel connection={connection} />, { apiClient });
  fireEvent.click(screen.getByText('Change API token'));
  return updateCredentials;
}

function typeToken(value: string): void {
  fireEvent.change(screen.getByPlaceholderText('New API token'), { target: { value } });
}

describe('FakturowniaCredentialsPanel', () => {
  afterEach(cleanup);

  it('should offer no change when the token comes from the environment', () => {
    renderWithProviders(
      <FakturowniaCredentialsPanel connection={{ ...connection, credentialsBacked: false }} />,
    );
    expect(screen.getByDisplayValue('Environment variable (not editable here)')).toBeDisabled();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('should send the trimmed token, confirm it and forget what was typed', async () => {
    const updateCredentials = openForm();
    typeToken('  new-token  ');
    fireEvent.click(screen.getByRole('button', { name: 'Save new token' }));

    await waitFor(() =>
      expect(updateCredentials).toHaveBeenCalledWith(connection.id, { apiToken: 'new-token' }),
    );
    expect(await findToastTitle('API token changed')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Change API token'));
    expect(screen.getByPlaceholderText('New API token')).toHaveValue('');
  });

  it('should keep save disabled while the field is blank', () => {
    openForm();
    typeToken('   ');
    expect(screen.getByRole('button', { name: 'Save new token' })).toBeDisabled();
  });

  it('should show why the change failed and keep the form open', async () => {
    openForm(vi.fn().mockRejectedValue(new ApiError('Forbidden', 403, null)));
    typeToken('new-token');
    fireEvent.click(screen.getByRole('button', { name: 'Save new token' }));

    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement();
    expect(screen.getByPlaceholderText('New API token')).toHaveValue('new-token');
  });
});
