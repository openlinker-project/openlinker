/**
 * ShoperCredentialsPanel Tests (#4447)
 *
 * The Shoper API token can be replaced from the edit page: env-backed tokens
 * stay read-only, a save sends `{ token }`, a rejected save keeps the value,
 * and a rejected or missing token opens the panel by itself.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREDENTIALS_FOCUS_STATE } from '../../../features/connections';
import { ApiError } from '../../../shared/api/api-error';
import {
  createMockApiClient,
  findToastTitle,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { ShoperCredentialsPanel } from './shoper-credentials-panel';

const shoperConnection = { ...sampleConnection, platformType: 'shoper' };
/** Queried by its label: proves the field's <label> and aria wiring reach the input. */
function tokenInput(): HTMLElement {
  return screen.getByLabelText('New API token');
}

/** The fold header; a toast can carry "API token" in its own name too. */
function head(): HTMLElement {
  return screen.getByRole('button', { name: /^API token\b.*Stored securely/ });
}
function openPanel(): void {
  fireEvent.click(head());
}

describe('ShoperCredentialsPanel', () => {
  afterEach(cleanup);

  it('is closed and reads "Saved" for a healthy credentials-backed connection', () => {
    renderWithProviders(<ShoperCredentialsPanel connection={shoperConnection} />);
    expect(head()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('shows a read-only field when the token lives in a server environment variable', () => {
    renderWithProviders(
      <ShoperCredentialsPanel connection={{ ...shoperConnection, credentialsBacked: false }} />
    );
    expect(
      screen.getByDisplayValue('Set in a server environment variable (not editable here)')
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save token' })).not.toBeInTheDocument();
  });

  it('sends only the trimmed token, toasts, and closes with an empty field', async () => {
    const updateCredentials = vi.fn().mockResolvedValue(undefined);
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    renderWithProviders(<ShoperCredentialsPanel connection={shoperConnection} />, { apiClient });

    openPanel();
    fireEvent.change(tokenInput(), {
      target: { value: '  shp_new_token_123456789  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

    await waitFor(() =>
      expect(updateCredentials).toHaveBeenCalledWith(shoperConnection.id, {
        token: 'shp_new_token_123456789',
      })
    );
    expect(await findToastTitle('API token saved')).toBeInTheDocument();
    await waitFor(() => expect(head()).toHaveAttribute('aria-expanded', 'false'));
    expect(tokenInput()).toHaveValue('');
  });

  it('cannot send an empty token or one made of spaces', () => {
    renderWithProviders(<ShoperCredentialsPanel connection={shoperConnection} />);
    openPanel();
    const save = screen.getByRole('button', { name: 'Save token' });
    expect(save).toBeDisabled();
    fireEvent.change(tokenInput(), { target: { value: '   ' } });
    expect(save).toBeDisabled();
    const message = screen.getByText('The token cannot be only spaces.');
    expect(tokenInput()).toHaveAttribute('aria-invalid', 'true');
    expect(tokenInput().getAttribute('aria-describedby')).toContain(message.id);
  });

  it('keeps the value and shows an error when the server rejects the token', async () => {
    const updateCredentials = vi
      .fn()
      .mockRejectedValue(new ApiError('credentials.token: invalid', 400, null));
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    renderWithProviders(<ShoperCredentialsPanel connection={shoperConnection} />, { apiClient });

    openPanel();
    fireEvent.change(tokenInput(), {
      target: { value: 'shp_bad_token' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(tokenInput()).toHaveValue('shp_bad_token');
    expect(head()).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens by itself and says why when Shoper rejected the saved token', () => {
    renderWithProviders(
      <ShoperCredentialsPanel connection={{ ...shoperConnection, status: 'needs_reauth' }} />
    );
    expect(head()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(
      screen.getByText('Shoper rejected the saved token. Replace it to resume syncing.')
    ).toBeInTheDocument();
  });

  it('opens with the caret in the field when a link asks for the credentials', async () => {
    renderWithProviders(<ShoperCredentialsPanel connection={shoperConnection} />, {
      route: `/connections/${shoperConnection.id}/edit`,
      routeState: CREDENTIALS_FOCUS_STATE,
    });
    expect(head()).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(tokenInput()).toHaveFocus(), {
      timeout: 1500,
    });
  });
});
