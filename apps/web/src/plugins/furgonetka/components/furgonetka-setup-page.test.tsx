import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FurgonetkaApi } from '../../../features/furgonetka';
import { ApiError } from '../../../shared/api/api-error';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { FurgonetkaSetupPage } from './furgonetka-setup-page';

const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal('location', { ...window.location, assign });
});

afterEach(() => {
  cleanup();
  assign.mockReset();
  vi.unstubAllGlobals();
});

function renderPage(
  startOAuth: ReturnType<typeof vi.fn>,
  route = '/connections/new/furgonetka',
  getById = vi.fn().mockResolvedValue(sampleConnection),
): void {
  const apiClient = createMockApiClient({
    furgonetka: { startOAuth: startOAuth as FurgonetkaApi['startOAuth'] },
    connections: { getById },
  });
  renderWithProviders(<FurgonetkaSetupPage />, {
    apiClient,
    route,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
}

describe('FurgonetkaSetupPage', () => {
  it('should start the authorization and leave for the Furgonetka sign-in page', async () => {
    const startOAuth = vi
      .fn()
      .mockResolvedValue({ authorizationUrl: 'https://furgonetka.example/oauth', state: 's1' });
    renderPage(startOAuth);

    fireEvent.change(screen.getByLabelText('Environment'), { target: { value: 'production' } });
    fireEvent.change(screen.getByLabelText('Connection name'), { target: { value: 'Main' } });
    fireEvent.change(screen.getByLabelText('Company id'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect with Furgonetka' }));

    await waitFor(() => {
      expect(startOAuth).toHaveBeenCalledWith({ environment: 'production', connectionName: 'Main', companyId: 12 });
    });
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://furgonetka.example/oauth');
    });
  });

  it('should say the OAuth app is not configured when the server answers 503', async () => {
    const error = new ApiError('not configured', 503, { code: 'OAUTH_ADAPTER_NOT_REGISTERED' });
    renderPage(vi.fn().mockRejectedValue(error));

    fireEvent.click(screen.getByRole('button', { name: 'Connect with Furgonetka' }));

    expect(await screen.findByText(/sign-in is not set up on this OpenLinker server/)).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('should re-authorize the named connection on its stored environment', async () => {
    const startOAuth = vi
      .fn()
      .mockResolvedValue({ authorizationUrl: 'https://furgonetka.example/oauth', state: 's1' });
    const getById = vi.fn().mockResolvedValue({
      ...sampleConnection,
      id: 'conn_fg',
      platformType: 'furgonetka',
      config: { environment: 'production' },
    });
    renderPage(startOAuth, '/connections/new/furgonetka?reauth=conn_fg', getById);

    expect(screen.getByText('Re-authorize this connection')).toBeInTheDocument();
    expect(screen.queryByLabelText('Connection name')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('Environment')).toHaveValue('production');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect with Furgonetka' }));

    await waitFor(() => {
      expect(startOAuth).toHaveBeenCalledWith({ environment: 'production', connectionId: 'conn_fg' });
    });
  });
});
