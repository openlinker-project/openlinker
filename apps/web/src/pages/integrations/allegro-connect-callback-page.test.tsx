import { cleanup, screen, waitFor } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../test/test-utils';
import { ApiError } from '../../shared/api/api-error';
import { getMessages } from '../../shared/i18n';
import { AllegroConnectCallbackPage } from './allegro-connect-callback-page';

const CALLBACK_ROUTE = '/integrations/allegro/connect/callback';

describe('AllegroConnectCallbackPage', () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
  });

  describe('one-click re-authentication (#4569)', () => {
    function ConnectionProbe(): ReactElement {
      const location = useLocation();
      return <output data-testid="landed">{`${location.pathname} ${JSON.stringify(location.state)}`}</output>;
    }
    const reauthedClient = (): ReturnType<typeof createMockApiClient> =>
      createMockApiClient({
        allegro: {
          handleCallback: vi.fn().mockResolvedValue({ message: 'ok', connectionId: 'conn-7', connectionName: 'Allegro' }),
        },
      });
    function renderReauthCallback(query: string, apiClient = reauthedClient(), rememberedState = 'csrf_state'): void {
      sessionStorage.setItem(
        'openlinker.oauthReauth',
        JSON.stringify({ connectionId: 'conn-7', platformType: 'allegro', state: rememberedState }),
      );
      renderWithProviders(
        <Routes>
          <Route path={CALLBACK_ROUTE} element={<AllegroConnectCallbackPage />} />
          <Route path="/connections/:connectionId" element={<ConnectionProbe />} />
        </Routes>,
        { apiClient, route: `${CALLBACK_ROUTE}${query}` },
      );
    }

    it('should return to the connection after a successful login, not show the created screen', async () => {
      renderReauthCallback('?code=auth_code&state=csrf_state');

      expect(await screen.findByTestId('landed')).toHaveTextContent('/connections/conn-7');
      expect(screen.queryByRole('heading', { name: 'Connection created' })).toBeNull();
      expect(sessionStorage.getItem('openlinker.oauthReauth')).toBeNull();
    });

    it('should carry a login for another account back to the connection banner', async () => {
      const apiClient = createMockApiClient({
        allegro: {
          handleCallback: vi.fn().mockRejectedValue(new ApiError('other', 400, { code: 'OAUTH_ACCOUNT_MISMATCH' })),
        },
      });
      renderReauthCallback('?code=auth_code&state=csrf_state', apiClient);

      expect(await screen.findByTestId('landed')).toHaveTextContent('/connections/conn-7 {"oauthReauth":{"outcome":"account-mismatch"}}');
    });

    it('should report a cancelled login on the connection, not start the wizard over', async () => {
      renderReauthCallback('?error=access_denied&state=csrf_state');

      expect(await screen.findByTestId('landed')).toHaveTextContent('{"oauthReauth":{"outcome":"cancelled"}}');
    });
    it('should show the created screen when a stale entry belongs to another login', async () => {
      renderReauthCallback('?code=auth_code&state=csrf_state', createMockApiClient(), 'abandoned_state');

      expect(await screen.findByRole('heading', { name: 'Connection created' })).toBeInTheDocument();
      expect(screen.getByText('conn_allegro_1')).toBeInTheDocument();
      expect(screen.queryByTestId('landed')).toBeNull();
    });

    it('should show the created screen when the API signed in another connection', async () => {
      renderReauthCallback('?code=auth_code&state=csrf_state', createMockApiClient());

      expect(await screen.findByRole('heading', { name: 'Connection created' })).toBeInTheDocument();
      expect(screen.queryByTestId('landed')).toBeNull();
      // An effect clears the entry after the screen is painted, so wait for it.
      await waitFor(() => expect(sessionStorage.getItem('openlinker.oauthReauth')).toBeNull());
    });
  });

  it('shows error state when Allegro returns ?error param', () => {
    renderWithProviders(<AllegroConnectCallbackPage />, {
      route: `${CALLBACK_ROUTE}?error=access_denied`,
    });

    expect(screen.getByRole('heading', { name: 'Authorisation denied' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /start over/i })).toHaveAttribute(
      'href',
      '/connections/new/allegro',
    );
  });

  it('shows error state when code or state params are missing', () => {
    renderWithProviders(<AllegroConnectCallbackPage />, {
      route: `${CALLBACK_ROUTE}?state=abc123`,
    });

    expect(screen.getByRole('heading', { name: 'Invalid callback' })).toBeInTheDocument();
  });

  it('shows loading state while mutation is pending', () => {
    const apiClient = createMockApiClient({
      allegro: { handleCallback: vi.fn().mockReturnValue(new Promise(() => {})) },
    });
    renderWithProviders(<AllegroConnectCallbackPage />, {
      apiClient,
      route: `${CALLBACK_ROUTE}?code=auth_code&state=csrf_state`,
    });

    expect(screen.getByRole('heading', { name: 'Completing authorisation' })).toBeInTheDocument();
  });

  it('shows success panel with connection details on mutation success', async () => {
    const apiClient = createMockApiClient({
      allegro: {
        handleCallback: vi.fn().mockResolvedValue({
          message: 'Connection created.',
          connectionId: 'conn_allegro_1',
          connectionName: 'Allegro sandbox',
        }),
      },
    });
    renderWithProviders(<AllegroConnectCallbackPage />, {
      apiClient,
      route: `${CALLBACK_ROUTE}?code=auth_code&state=csrf_state`,
    });

    expect(await screen.findByRole('heading', { name: 'Connection created' })).toBeInTheDocument();
    expect(screen.getByText('Allegro sandbox')).toBeInTheDocument();
    expect(screen.getByText('conn_allegro_1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /go to connection/i })).toHaveAttribute(
      'href',
      '/connections/conn_allegro_1',
    );
  });

  it('shows error state on mutation failure with generic error', async () => {
    const apiClient = createMockApiClient({
      allegro: {
        handleCallback: vi.fn().mockRejectedValue(
          new ApiError('Token exchange failed', 502, { code: 'NOT_A_REAL_CODE' }),
        ),
      },
    });
    renderWithProviders(<AllegroConnectCallbackPage />, {
      apiClient,
      route: `${CALLBACK_ROUTE}?code=auth_code&state=some_state`,
    });

    expect(await screen.findByRole('heading', { name: 'Authorisation failed' })).toBeInTheDocument();
    expect(screen.getByText(getMessages('errors').status['5xx'])).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /try again/i })).toHaveAttribute(
      'href',
      '/connections/new/allegro',
    );
  });

  it('shows friendly message when OAuth state was already used', async () => {
    const apiClient = createMockApiClient({
      allegro: {
        handleCallback: vi.fn().mockRejectedValue(
          new ApiError('Invalid or expired OAuth state parameter', 400, {
            message: 'Invalid or expired OAuth state parameter',
            code: 'OAUTH_STATE_INVALID',
          }),
        ),
      },
    });
    renderWithProviders(<AllegroConnectCallbackPage />, {
      apiClient,
      route: `${CALLBACK_ROUTE}?code=auth_code&state=expired_state`,
    });

    expect(await screen.findByRole('heading', { name: 'Authorisation already completed' })).toBeInTheDocument();
    expect(screen.getByText(/This authorisation link was already used/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view connections/i })).toHaveAttribute(
      'href',
      '/connections',
    );
  });
});
