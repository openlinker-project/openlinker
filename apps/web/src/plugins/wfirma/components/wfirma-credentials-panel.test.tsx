import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import {
  createMockApiClient,
  findToastTitle,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { WfirmaCredentialsPanel } from './wfirma-credentials-panel';

const connection = { ...sampleConnection, platformType: 'wfirma' };

function openForm(updateCredentials = vi.fn().mockResolvedValue(undefined)): typeof updateCredentials {
  const apiClient = createMockApiClient({ connections: { updateCredentials } });
  renderWithProviders(<WfirmaCredentialsPanel connection={connection} />, { apiClient });
  fireEvent.click(screen.getByText('Change keys'));
  return updateCredentials;
}

const LABELS = ['Access key (accessKey)', 'Secret key (secretKey)', 'Application key (appKey)'];

function typeKeys(...values: string[]): void {
  values.forEach((value, i) => {
    fireEvent.change(screen.getByLabelText(LABELS[i]), { target: { value } });
  });
}

describe('WfirmaCredentialsPanel', () => {
  afterEach(cleanup);

  it('should offer no change when the keys come from the environment', () => {
    renderWithProviders(
      <WfirmaCredentialsPanel connection={{ ...connection, credentialsBacked: false }} />,
    );
    expect(screen.getByDisplayValue('Environment variable (not editable here)')).toBeDisabled();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('should send the three trimmed keys, confirm and forget what was typed', async () => {
    const updateCredentials = openForm();
    typeKeys(' a ', ' b ', ' c ');
    fireEvent.click(screen.getByRole('button', { name: 'Save new keys' }));

    await waitFor(() =>
      expect(updateCredentials).toHaveBeenCalledWith(connection.id, {
        accessKey: 'a',
        secretKey: 'b',
        appKey: 'c',
      }),
    );
    expect(await findToastTitle('Keys changed')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Change keys'));
    for (const label of LABELS) expect(screen.getByLabelText(label)).toHaveValue('');
  });

  it('should keep save disabled until all three keys are filled', () => {
    openForm();
    typeKeys('a', 'b', '   ');
    expect(screen.getByRole('button', { name: 'Save new keys' })).toBeDisabled();
  });

  it('should show why the change failed and keep the form open', async () => {
    openForm(vi.fn().mockRejectedValue(new ApiError('Forbidden', 403, null)));
    typeKeys('a', 'b', 'c');
    fireEvent.click(screen.getByRole('button', { name: 'Save new keys' }));

    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText(LABELS[2])).toHaveValue('c');
  });
});
