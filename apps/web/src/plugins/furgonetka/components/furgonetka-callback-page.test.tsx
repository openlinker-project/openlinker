import { cleanup, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FurgonetkaApi } from '../../../features/furgonetka';
import { ApiError } from '../../../shared/api/api-error';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { FurgonetkaCallbackPage } from './furgonetka-callback-page';

const CALLBACK_ROUTE = '/integrations/furgonetka/connect/callback';

/** The page reads the redirect from `window.location`, so the address bar is set too. */
function renderAt(search: string, handleCallback: FurgonetkaApi['handleCallback']): void {
  window.history.replaceState({}, '', `${CALLBACK_ROUTE}${search}`);
  const apiClient = createMockApiClient({ furgonetka: { handleCallback } });
  renderWithProviders(
    <Routes>
      <Route path={CALLBACK_ROUTE} element={<FurgonetkaCallbackPage />} />
      <Route path="/connections/:connectionId" element={<p>connection page</p>} />
    </Routes>,
    { apiClient, route: `${CALLBACK_ROUTE}${search}` },
  );
}

describe('FurgonetkaCallbackPage', () => {
  afterEach(() => {
    cleanup();
    window.history.replaceState({}, '', '/');
  });

  it('should say the code is missing and call nothing when the redirect has no code', () => {
    const handleCallback = vi.fn();
    renderAt('?state=s1', handleCallback);
    expect(screen.getByRole('heading', { name: 'No authorization code' })).toBeInTheDocument();
    expect(handleCallback).not.toHaveBeenCalled();
  });

  it('should send the code and state once and land on the connection page', async () => {
    const handleCallback = vi.fn().mockResolvedValue({
      message: 'Furgonetka account connected.',
      connectionId: 'conn_fg_1',
      connectionName: 'Furgonetka sandbox',
    });
    renderAt('?code=c1&state=s1', handleCallback);
    expect(await screen.findByText('connection page')).toBeInTheDocument();
    expect(handleCallback).toHaveBeenCalledTimes(1);
    expect(handleCallback).toHaveBeenCalledWith('c1', 's1');
  });

  it('should tell the operator to try again when Furgonetka refused the code', async () => {
    const error = new ApiError('refused', 400, { code: 'OAUTH_CODE_EXCHANGE_REJECTED' });
    renderAt('?code=c1&state=s1', vi.fn().mockRejectedValue(error));
    expect(await screen.findByText(/valid for only 30 seconds, so try again/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/connections/new/furgonetka');
  });

  it('should send the operator to the connections list when the state was already used', async () => {
    const error = new ApiError('invalid', 400, { code: 'OAUTH_STATE_INVALID' });
    renderAt('?code=c1&state=s1', vi.fn().mockRejectedValue(error));
    expect(await screen.findByRole('heading', { name: 'Authorization no longer valid' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All connections' })).toHaveAttribute('href', '/connections');
  });
});
