/**
 * Bench app layout (#3653)
 *
 * `/bench` renders the application's own `ShellTopbar` with no sidebar. What
 * is asserted here is what the bench-only topbar used to get wrong or leave
 * out: the logo, the signed-in packer's name (story A4), a user menu whose
 * Sign out lands on `/login`, and no search for a packer.
 *
 * @module app/layouts
 */
import { useEffect, type ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { BenchAppLayout } from './bench-app-layout';
import { getMessages, interpolate } from '../../shared/i18n';
import { SessionProvider } from '../../shared/auth/session-provider';
import { useSession } from '../../shared/auth/use-session';
import type { SessionAdapter } from '../../shared/auth/session-adapter';
import { ANONYMOUS_SESSION, type Session, type SessionUser } from '../../shared/auth/session.types';
import { useBenchOpenBoxPublisher } from '../../features/bench/hooks/bench-open-box-context';
import { ToastProvider } from '../../shared/ui/toast-provider';
import { ApiClientProvider } from '../api/api-client-provider';
import { ThemeProvider } from '../../shared/theme/theme-provider';
import { LocaleProvider } from '../../shared/i18n';
import type { RouteCrumbHandle } from '../nav-registry.types';
import { createAuthenticatedSessionAdapter, createMockApiClient } from '../../test/test-utils';

const benchCrumb: RouteCrumbHandle = { crumb: { group: 'operations', page: 'packBench' } };

const PACKER: SessionUser = {
  id: 'user_packer',
  username: 'jon_smith_packer',
  email: 'packer@example.com',
  role: 'packer',
  permissions: ['bench:write'],
  analyticsConsent: true,
};

function renderBench(
  adapter: SessionAdapter,
  body: ReactElement = <div data-testid="bench-body-stub">bench</div>,
  entry: { pathname: string; state?: unknown } = { pathname: '/bench' }
): ReturnType<typeof render> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/bench',
        handle: benchCrumb,
        element: (
          <BenchAppLayout>
            {body}
            <Outlet />
          </BenchAppLayout>
        ),
      },
      { path: '/login', element: <p>Login page</p> },
      { path: '/orders', element: <p>Orders page</p> },
      { path: '/customers', element: <p>Customers page</p> },
      { path: '/change-password', element: <p>Change password page</p> },
    ],
    { initialEntries: [entry] }
  );

  return render(
    <ThemeProvider>
      <LocaleProvider locale="en">
        <SessionProvider adapter={adapter}>
          <ToastProvider>
            <ApiClientProvider client={createMockApiClient()}>
              <QueryClientProvider client={queryClient}>
                <RouterProvider router={router} />
              </QueryClientProvider>
            </ApiClientProvider>
          </ToastProvider>
        </SessionProvider>
      </LocaleProvider>
    </ThemeProvider>
  );
}

function renderWithUser(user: SessionUser): ReturnType<typeof render> {
  return renderBench(createAuthenticatedSessionAdapter(user));
}

describe('BenchAppLayout (#3653)', () => {
  it('renders the application topbar with the logo and the bench crumb', async () => {
    const { container } = renderWithUser(PACKER);

    await screen.findByRole('button', { name: /Account menu for jon_smith_packer/i });
    expect(container.querySelector('.shell-topbar .shell-brand__mark')).toHaveAttribute(
      'src',
      '/openlinker-logo.svg'
    );
    expect(screen.getByText('Pack bench')).toBeInTheDocument();
    expect(screen.getByTestId('bench-body-stub')).toBeInTheDocument();
  });

  it('renders no sidebar and no menu button, because there is nothing to open', async () => {
    const { container } = renderWithUser(PACKER);

    await screen.findByRole('button', { name: /Account menu for/i });
    expect(screen.queryByRole('button', { name: 'Open menu' })).not.toBeInTheDocument();
    expect(container.querySelector('.shell-sidebar')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument();
  });

  it('A4 - names the signed-in packer without any interaction', async () => {
    renderWithUser(PACKER);

    expect(
      await screen.findByRole('button', { name: /Account menu for jon_smith_packer/i })
    ).toBeInTheDocument();
  });

  it('should render the packer name inside the bench-scoped shell when signed in (A4)', async () => {
    // jsdom applies no stylesheet, so the narrow-width half of A4 is asserted
    // against `index.css` in `bench-app-layout-styles.test.ts`; this pins the
    // other half - the class that rule is scoped to is really on the bench.
    const { container } = renderWithUser(PACKER);

    await screen.findByRole('button', { name: /Account menu for jon_smith_packer/i });
    expect(container.querySelector('.shell--bench .shell-user-chip__name')).toHaveTextContent(
      'jon_smith_packer'
    );
  });

  it('offers a packer no search, since every other page sends them back here', async () => {
    renderWithUser(PACKER);

    await screen.findByRole('button', { name: /Account menu for/i });
    expect(
      screen.queryByRole('button', { name: /Open command palette/i })
    ).not.toBeInTheDocument();
  });

  it('keeps the search for an admin looking at the floor', async () => {
    renderBench(createAuthenticatedSessionAdapter());

    expect(
      await screen.findByRole('button', { name: /Open command palette/i })
    ).toBeInTheDocument();
  });

  it('redirects a signed-in packer owing a password change to /change-password without mounting the bench (#3732)', async () => {
    renderWithUser({ ...PACKER, mustChangePassword: true });

    expect(await screen.findByText('Change password page')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-body-stub')).not.toBeInTheDocument();
  });

  it('keeps an anonymous (idle-locked) session on the bench rather than redirecting it (#3732)', async () => {
    renderBench({
      async getSession(): Promise<Session> {
        return ANONYMOUS_SESSION;
      },
      async getAccessToken(): Promise<string | null> {
        return null;
      },
      async persistSession(): Promise<void> {},
      async clearSession(): Promise<void> {},
    });

    expect(await screen.findByTestId('bench-body-stub')).toBeInTheDocument();
    expect(screen.queryByText('Change password page')).not.toBeInTheDocument();
  });

  it('signs out to /login, like every other page', async () => {
    const user = userEvent.setup();
    renderWithUser(PACKER);

    await user.click(await screen.findByRole('button', { name: /Account menu for/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-body-stub')).not.toBeInTheDocument();
  });

  describe('the way back for staff (#4343, ADR-089)', () => {
    const OPERATOR: SessionUser = { ...PACKER, id: 'u2', username: 'op', role: 'operator' };

    function OpenBox(): ReactElement {
      const publish = useBenchOpenBoxPublisher();
      useEffect(() => {
        publish({ reference: 'OL-4471', verified: 1, total: 3 });
      }, [publish]);
      return <div data-testid="bench-body-stub">box</div>;
    }

    it('offers a packer no way back', async () => {
      renderWithUser(PACKER);

      await screen.findByRole('button', { name: /Account menu for/i });
      expect(screen.queryByTestId('bench-back')).not.toBeInTheDocument();
    });

    it('offers staff a back button that goes to /orders with no entry page and no box open', async () => {
      const user = userEvent.setup();
      renderWithUser(OPERATOR);

      await user.click(await screen.findByTestId('bench-back'));

      expect(await screen.findByText('Orders page')).toBeInTheDocument();
    });

    it('goes back to the page the user came from', async () => {
      const user = userEvent.setup();
      renderBench(createAuthenticatedSessionAdapter(OPERATOR), undefined, {
        pathname: '/bench',
        state: { from: '/customers' },
      });

      await user.click(await screen.findByTestId('bench-back'));

      expect(await screen.findByText('Customers page')).toBeInTheDocument();
    });

    it('asks first when a box is open, names the parcel and keeps the box on Stay', async () => {
      const user = userEvent.setup();
      renderBench(createAuthenticatedSessionAdapter(OPERATOR), <OpenBox />);

      await user.click(await screen.findByTestId('bench-back'));

      expect(await screen.findByText(getMessages('bench').leave.title)).toBeInTheDocument();
      // Names the parcel and the units already counted, in the catalogue's words.
      const leaveBody = getMessages('bench').leave.body;
      expect(document.body).toHaveTextContent('OL-4471');
      expect(document.body).toHaveTextContent(
        interpolate(leaveBody.slice(leaveBody.indexOf('{parcel}') + '{parcel}'.length), { verified: 1, total: 3 }).trim()
      );
      await user.click(screen.getByRole('button', { name: getMessages('bench').leave.stay }));
      expect(screen.queryByText('Orders page')).not.toBeInTheDocument();
    });

    it('is withdrawn the moment the lock clears the session, even while the logout request hangs (#4340)', async () => {
      const user = userEvent.setup();
      // The idle lock calls `clearSession()`; a warehouse network can hold the
      // logout POST for a long time, and the bench must read as signed out
      // for all of it.
      function LockNow(): ReactElement {
        const { clearSession } = useSession();
        return (
          <button type="button" data-testid="bench-body-stub" onClick={() => void clearSession()}>
            lock
          </button>
        );
      }
      renderBench(
        {
          ...createAuthenticatedSessionAdapter(OPERATOR),
          clearSession: () => new Promise<void>(() => undefined),
        },
        <LockNow />
      );

      await screen.findByTestId('bench-back');
      await user.click(screen.getByTestId('bench-body-stub'));

      expect(screen.queryByTestId('bench-back')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Account menu for/i })).not.toBeInTheDocument();
    });

    it('is not offered under the idle lock', async () => {
      renderBench({
        async getSession(): Promise<Session> {
          return ANONYMOUS_SESSION;
        },
        async getAccessToken(): Promise<string | null> {
          return null;
        },
        async persistSession(): Promise<void> {},
        async clearSession(): Promise<void> {},
      });

      await screen.findByTestId('bench-body-stub');
      expect(screen.queryByTestId('bench-back')).not.toBeInTheDocument();
    });
  });
});
