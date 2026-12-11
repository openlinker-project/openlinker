import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { createAuthenticatedSessionAdapter, createMockApiClient } from '../test/test-utils';
import { ApiClientProvider } from './api/api-client-provider';
import { buildCoreChildren, rootRoute } from './routes/root.route';
import { SessionProvider } from '../shared/auth/session-provider';
import { ToastProvider } from '../shared/ui/toast-provider';
import { LocaleProvider } from '../shared/i18n';
import { PluginRegistryProvider } from '../shared/plugins';
import { plugins as inTreePlugins } from '../plugins';

/**
 * The route tree with the AI UI switched on (#4549). The default `rootRoute`
 * is built at module load from the build's flag, which is off.
 */
const AI_UI_ON_ROUTE: RouteObject = {
  path: rootRoute.path,
  element: rootRoute.element,
  children: buildCoreChildren(false, true),
};

interface RenderAppResult {
  router: ReturnType<typeof createMemoryRouter>;
  view: ReturnType<typeof render>;
}

function renderApp(
  initialEntries: string[],
  sessionAdapter = createAuthenticatedSessionAdapter(),
  route: RouteObject = rootRoute,
): RenderAppResult {
  const router = createMemoryRouter([route], { initialEntries });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const apiClient = createMockApiClient();

  const view = render(
    <LocaleProvider locale="en">
      <PluginRegistryProvider plugins={inTreePlugins}>
        <SessionProvider adapter={sessionAdapter}>
          <ToastProvider>
            <ApiClientProvider client={apiClient}>
              <QueryClientProvider client={queryClient}>
                <RouterProvider router={router} />
              </QueryClientProvider>
            </ApiClientProvider>
          </ToastProvider>
        </SessionProvider>
      </PluginRegistryProvider>
    </LocaleProvider>,
  );

  return { router, view };
}

describe('App', () => {
  it('renders the authenticated shell for live routes', async () => {
    const { view } = renderApp(['/']);

    expect(
      await screen.findByRole('heading', { name: 'Analytics' }, { timeout: 10000 }),
    ).toBeInTheDocument();
    const primaryNavigation = within(view.container).getByRole('navigation', {
      name: 'Primary',
    });
    expect(within(primaryNavigation).getByText('Connections').closest('a')).toHaveAttribute(
      'href',
      '/connections',
    );
    expect(screen.getAllByText(/^(Dev|Development)$/)).not.toHaveLength(0);
  });

  it('renders orders list page from the primary navigation', async () => {
    const { view } = renderApp(['/orders']);

    expect(await screen.findByRole('heading', { name: 'Orders' }, { timeout: 10000 })).toBeInTheDocument();
    const primaryNavigation = within(view.container).getByRole('navigation', {
      name: 'Primary',
    });
    expect(within(primaryNavigation).getByText('Orders').closest('a')).toHaveAttribute(
      'href',
      '/orders',
    );
  });

  it('renders the insights page at /insights (#2740)', async () => {
    const { view } = renderApp(['/insights']);

    expect(
      await screen.findByRole('heading', { name: 'Operations overview' }, { timeout: 10000 }),
    ).toBeInTheDocument();
    const primaryNavigation = within(view.container).getByRole('navigation', {
      name: 'Primary',
    });
    expect(within(primaryNavigation).getByText('System health').closest('a')).toHaveAttribute(
      'href',
      '/insights',
    );
  });

  it('redirects the legacy /analytics bookmark to / (#2740)', async () => {
    const { router } = renderApp(['/analytics']);

    await waitFor(
      () => {
        expect(router.state.location.pathname).toBe('/');
      },
      { timeout: 5000 },
    );
    expect(
      await screen.findByRole('heading', { name: 'Analytics' }, { timeout: 10000 }),
    ).toBeInTheDocument();
  });

  it('redirects legacy /settings/prompt-templates to /ai/prompt-templates (#377)', async () => {
    const { router } = renderApp(['/settings/prompt-templates'], undefined, AI_UI_ON_ROUTE);

    // `<Navigate replace>` fires on first render; wait for the router's
    // location to reflect the target path.
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/ai/prompt-templates');
    }, { timeout: 5000 });
  });

  it('redirects legacy /settings/prompt-templates/:id to /ai/prompt-templates/:id (#377)', async () => {
    const { router } = renderApp(['/settings/prompt-templates/tmpl-42'], undefined, AI_UI_ON_ROUTE);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/ai/prompt-templates/tmpl-42');
    }, { timeout: 5000 });
  });
});
