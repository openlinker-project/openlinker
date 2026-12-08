/**
 * ShoperCredentialsPanel Tests (#4447)
 *
 * The Shoper API token can be replaced from the edit page: env-backed tokens
 * stay read-only, a save sends `{ token }`, a rejected save keeps the value,
 * a rejected or missing token says why and makes "Replace token" primary, and
 * a link asking for the credentials opens the form with the caret in the field.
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

/** Queried by its label: proves the <label> reaches the input. */
function tokenInput(): HTMLElement {
  return screen.getByLabelText('New API token');
}
function replaceButton(): HTMLElement | null {
  return screen.queryByRole('button', { name: 'Replace token' });
}
function isOpen(container: HTMLElement): boolean {
  return container.querySelector('.shoper-token')?.classList.contains('is-editing') ?? false;
}

describe('ShoperCredentialsPanel', () => {
  afterEach(cleanup);

  it('is closed with a secondary "Replace token" for a healthy connection', () => {
    const { container } = renderWithProviders(
      <ShoperCredentialsPanel connection={shoperConnection} />
    );
    expect(isOpen(container)).toBe(false);
    expect(replaceButton()).toHaveClass('button--secondary');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows a read-only value when the token lives in a server environment variable', () => {
    renderWithProviders(
      <ShoperCredentialsPanel connection={{ ...shoperConnection, credentialsBacked: false }} />
    );
    expect(screen.getByText('Set on the server')).toBeInTheDocument();
    expect(replaceButton()).not.toBeInTheDocument();
    expect(screen.queryByLabelText('New API token')).not.toBeInTheDocument();
  });

  it('sends only the trimmed token, toasts, and closes with an empty field', async () => {
    const updateCredentials = vi.fn().mockResolvedValue(undefined);
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    const { container } = renderWithProviders(
      <ShoperCredentialsPanel connection={shoperConnection} />,
      { apiClient }
    );

    fireEvent.click(replaceButton() as HTMLElement);
    expect(isOpen(container)).toBe(true);
    fireEvent.change(tokenInput(), { target: { value: '  shp_new_token_123456789  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

    await waitFor(() =>
      expect(updateCredentials).toHaveBeenCalledWith(shoperConnection.id, {
        token: 'shp_new_token_123456789',
      })
    );
    expect(await findToastTitle('API token saved')).toBeInTheDocument();
    await waitFor(() => expect(isOpen(container)).toBe(false));
    expect(tokenInput()).toHaveValue('');
    expect(
      screen.getByText('Token replaced just now. The connection is active again.')
    ).toBeInTheDocument();
  });

  it('does not claim a disabled connection is active again after a replaced token', async () => {
    const updateCredentials = vi.fn().mockResolvedValue(undefined);
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    renderWithProviders(
      <ShoperCredentialsPanel connection={{ ...shoperConnection, status: 'disabled' }} />,
      { apiClient }
    );

    fireEvent.click(replaceButton() as HTMLElement);
    fireEvent.change(tokenInput(), { target: { value: 'shp_new_token_123456789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

    expect(await screen.findByText('Token replaced just now.')).toBeInTheDocument();
    expect(screen.queryByText(/active again/)).not.toBeInTheDocument();
  });

  it('keeps the collapsed help steps out of the accessibility tree', () => {
    const { container } = renderWithProviders(
      <ShoperCredentialsPanel connection={shoperConnection} />
    );
    fireEvent.click(replaceButton() as HTMLElement);
    const steps = container.querySelector('.shoper-token__how');
    expect(steps).toHaveAttribute('inert');
    fireEvent.click(screen.getByRole('button', { name: 'Where do I find the token?' }));
    expect(steps).not.toHaveAttribute('inert');
  });

  it('cannot send an empty token or one made of spaces', () => {
    renderWithProviders(<ShoperCredentialsPanel connection={shoperConnection} />);
    fireEvent.click(replaceButton() as HTMLElement);
    const save = screen.getByRole('button', { name: 'Save token' });
    expect(save).toBeDisabled();
    fireEvent.change(tokenInput(), { target: { value: '   ' } });
    expect(save).toBeDisabled();
    const message = screen.getByText('The token cannot be only spaces.');
    expect(tokenInput()).toHaveAttribute('aria-invalid', 'true');
    expect(tokenInput().getAttribute('aria-describedby')).toContain(message.id);
  });

  it('keeps the value and shows the server reason when the token is rejected', async () => {
    const updateCredentials = vi
      .fn()
      .mockRejectedValue(new ApiError('credentials.token: invalid', 400, null));
    const apiClient = createMockApiClient({ connections: { updateCredentials } });
    const { container } = renderWithProviders(
      <ShoperCredentialsPanel connection={shoperConnection} />,
      { apiClient }
    );

    fireEvent.click(replaceButton() as HTMLElement);
    fireEvent.change(tokenInput(), { target: { value: 'shp_bad_token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

    expect(await screen.findByText('The token could not be saved')).toBeInTheDocument();
    expect(screen.getByText(/^400 · /)).toBeInTheDocument();
    await waitFor(() => expect(tokenInput()).toHaveFocus());
    expect(tokenInput()).toHaveValue('shp_bad_token');
    expect(isOpen(container)).toBe(true);
  });

  it('says why and makes "Replace token" primary when Shoper rejected the saved token', () => {
    renderWithProviders(
      <ShoperCredentialsPanel connection={{ ...shoperConnection, status: 'needs_reauth' }} />
    );
    expect(replaceButton()).toHaveClass('button--primary');
    expect(
      screen.getByText('Shoper rejected the saved token. Replace it to resume syncing.')
    ).toBeInTheDocument();
  });

  it('opens with the caret in the field when a link asks for the credentials', async () => {
    const { container } = renderWithProviders(
      <ShoperCredentialsPanel connection={shoperConnection} />,
      {
        route: `/connections/${shoperConnection.id}/edit`,
        routeState: CREDENTIALS_FOCUS_STATE,
      }
    );
    expect(isOpen(container)).toBe(true);
    await waitFor(() => expect(tokenInput()).toHaveFocus(), { timeout: 1500 });
  });

  it('toggles the token between hidden and shown', () => {
    renderWithProviders(<ShoperCredentialsPanel connection={shoperConnection} />);
    fireEvent.click(replaceButton() as HTMLElement);
    expect(tokenInput()).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show the token' }));
    expect(tokenInput()).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide the token' }));
    expect(tokenInput()).toHaveAttribute('type', 'password');
  });
});
