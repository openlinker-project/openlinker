/**
 * AppShell Tests
 *
 * Smoke tests for the authenticated-app chrome: nav-group composition,
 * breadcrumb resolution, mobile-drawer open/close behaviour, and regression
 * guards against dead UI in the topbar.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryRouter,
  useNavigate,
  type RouteObject,
} from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeNavTarget, AppShell } from './app-shell';
import type { RouteCrumbHandle } from './nav-registry.types';
import { navDemoRestrictedMessage } from '../shared/config/demo-mode';
import { SessionProvider } from '../shared/auth/session-provider';
import type { SessionAdapter } from '../shared/auth/session-adapter';
import { ToastProvider } from '../shared/ui/toast-provider';
import { ApiClientProvider } from './api/api-client-provider';
import type { ApiClient } from './api/api-client';
import { ThemeProvider } from '../shared/theme/theme-provider';
import { LocaleProvider } from '../shared/i18n';
import { createAuthenticatedSessionAdapter, createMockApiClient } from '../test/test-utils';

const captureDemoEvent = vi.fn();
vi.mock('../features/demo', async (): Promise<object> => {
  const actual = await vi.importActual<object>('../features/demo');
  return {
    ...actual,
    captureDemoEvent: (...args: unknown[]): unknown => captureDemoEvent(...args),
  };
});

// These tests cover the AI entries as they render once the assistant launches;
// the withheld default is covered in nav-registry.test.ts (#4549).
beforeEach(() => {
  vi.stubEnv('VITE_OL_AI_UI_ENABLED', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

interface RenderShellOptions {
  apiClient?: ApiClient;
  pathname?: string;
  sessionAdapter?: SessionAdapter;
}

const PAGE_CONTENT = <div data-testid="page-content">Page content</div>;

const dashboardCrumb: RouteCrumbHandle = {
  crumb: { group: 'start', title: 'Dashboard' },
};
const connectionsCrumb: RouteCrumbHandle = {
  crumb: { group: 'administration', page: 'connections' },
};

function ShellLayout({ children }: { children: ReactNode }): ReactElement {
  return <AppShell>{children}</AppShell>;
}

/**
 * Build a minimal data-router tree wrapping `AppShell`. We can't use the
 * real `rootRoute` here — it imports lazy page modules that pull the full
 * feature graph — but we mirror the route shape the shell expects:
 * an outer layout route whose children carry the crumb `handle`s the test
 * pathnames need. The wildcard `*` child has no handle so the
 * unknown-routes fallback test exercises the `DEFAULT_CRUMB` branch.
 */
function buildShellRouter(pathname: string): ReturnType<typeof createMemoryRouter> {
  const routes: RouteObject[] = [
    {
      path: '/',
      element: (
        <ShellLayout>
          <Outlet />
        </ShellLayout>
      ),
      children: [
        { index: true, handle: dashboardCrumb, element: PAGE_CONTENT },
        { path: 'connections', handle: connectionsCrumb, element: PAGE_CONTENT },
        { path: 'orders', element: PAGE_CONTENT },
        { path: '*', element: PAGE_CONTENT },
      ],
    },
  ];
  return createMemoryRouter(routes, { initialEntries: [pathname] });
}

function renderShell({
  apiClient = createMockApiClient(),
  pathname = '/',
  sessionAdapter,
}: RenderShellOptions = {}): ReturnType<typeof render> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const adapter = sessionAdapter ?? createAuthenticatedSessionAdapter();
  const router = buildShellRouter(pathname);

  return render(
    <ThemeProvider>
      <LocaleProvider locale="en">
        <SessionProvider adapter={adapter}>
          <ToastProvider>
            <ApiClientProvider client={apiClient}>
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

function getDrawer(): HTMLDialogElement {
  const drawer = document.querySelector('dialog.shell-drawer');
  if (!(drawer instanceof HTMLDialogElement)) {
    throw new Error('shell drawer dialog not found');
  }
  return drawer;
}

describe('activeNavTarget', () => {
  it('should light the longest parent, and an end entry only on its own path', () => {
    const targets = [
      { to: '/' },
      { to: '/orders' },
      { to: '/orders/failed' },
      { to: '/plugin', end: true },
    ];
    expect(activeNavTarget('/orders/123', targets)).toBe('/orders');
    expect(activeNavTarget('/orders/failed', targets)).toBe('/orders/failed');
    expect(activeNavTarget('/plugin', targets)).toBe('/plugin');
    expect(activeNavTarget('/plugin/sub', targets)).toBeUndefined();
    expect(activeNavTarget('/', targets)).toBe('/');
  });

  it('should light Bundles, not Products, on a bundle detail page (#4559)', () => {
    const targets = [{ to: '/products' }, { to: '/products/bundles' }];
    expect(activeNavTarget('/products/bundles/123', targets)).toBe('/products/bundles');
    expect(activeNavTarget('/products/123', targets)).toBe('/products');
  });
});

describe('AppShell', () => {
  afterEach(() => {
    cleanup();
    captureDemoEvent.mockClear();
    window.localStorage.clear();
  });

  it('renders the variant-F group headings and no Planned footer (#4551, #2364)', () => {
    renderShell({ pathname: '/' });

    const primary = screen.getByRole('navigation', { name: 'Primary' });
    for (const heading of ['Sales', 'Catalog', 'Warehouse & shipping', 'Administration']) {
      expect(within(primary).getByText(heading)).toBeInTheDocument();
    }
    // The top block carries no heading of its own.
    expect(within(primary).queryByText('Start', { selector: '.shell-nav__label-text' })).toBeNull();
    // `Automations` was the group's only item; promoting it emptied the group,
    // and an empty group heading is worse than no group.
    expect(within(primary).queryByText('Planned')).toBeNull();

    expect(within(primary).getByText('Sync progress').closest('a')).toHaveAttribute(
      'href',
      '/cursors'
    );

    expect(within(primary).queryByText('Add connection')).toBeNull();
  });

  it('links Automations to its rules page rather than disabling it (#2364)', async () => {
    renderShell({ pathname: '/' });

    const primary = screen.getByRole('navigation', { name: 'Primary' });
    // `find`, not `get`: the item is permission-gated on `automations:read`
    // (#2358 review I5), so it appears only once the session resolves — the
    // same reason the AI-group assertions below are async.
    const automations = await within(primary).findByText('Automations');

    expect(automations.closest('a')).toHaveAttribute('href', '/automations');
    // The disabled-placeholder attributes must be GONE, not merely unasserted:
    // a live link that still carried `aria-disabled` would read as unusable to
    // a screen reader while working for everyone else.
    expect(automations).not.toHaveAttribute('aria-disabled');
    expect(automations).not.toHaveAttribute('tabindex', '-1');
  });

  it('hides Automations from a session without automations:read (#2358 I5)', async () => {
    // A `viewer` holds no `automations:read`, and every AutomationsController
    // route is `@Roles('admin', 'operator')` — so showing the entry offered a
    // link whose first request 403s. Absence is the honest rendering.
    const viewerAdapter = createAuthenticatedSessionAdapter({
      id: 'u2',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: ['orders:read'],
      analyticsConsent: true,
    });
    renderShell({ pathname: '/', sessionAdapter: viewerAdapter });

    // Wait for the session to resolve before asserting absence, or the
    // assertion passes on the pre-resolution render for the wrong reason.
    await screen.findAllByText('viewer');
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(primary).queryByText('Automations')).toBeNull();
    // The rest of the menu is untouched - the gate is per-item, not per-group.
    expect(within(primary).getByText('Orders')).toBeInTheDocument();
    expect(within(primary).getByText('Sales')).toBeInTheDocument();
  });

  it('lists Prompt templates under Settings for admin sessions (#377)', async () => {
    renderShell({ pathname: '/' });
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    // Admin areas render only once the session resolves to admin, so use `find`.
    const promptTemplates = await within(primary).findByText('Prompt templates');
    expect(promptTemplates.closest('a')).toHaveAttribute('href', '/ai/prompt-templates');
  });

  it('hides the AI entries from non-admin sessions (#377)', async () => {
    const viewerAdapter = createAuthenticatedSessionAdapter({
      id: 'u2',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: [],
      analyticsConsent: true,
    });
    renderShell({ pathname: '/', sessionAdapter: viewerAdapter });
    // Wait for the viewer username to land in the DOM — a reliable signal
    // that the session has resolved, without depending on a specific
    // component's aria-label wording. Only then is the absence assertion
    // meaningful.
    await screen.findAllByText('viewer');
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(primary).queryByText('Prompt templates')).toBeNull();
    expect(within(primary).queryByText('Provider settings')).toBeNull();
  });

  it('locks the admin areas for a non-admin in demo mode (#1379)', async () => {
    const viewerAdapter = createAuthenticatedSessionAdapter({
      id: 'u2',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: [],
      analyticsConsent: true,
    });
    const demoApiClient = createMockApiClient({
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
    });
    renderShell({ pathname: '/', apiClient: demoApiClient, sessionAdapter: viewerAdapter });

    const primary = screen.getByRole('navigation', { name: 'Primary' });
    // Wait for the demo-mode config to resolve and transform the groups.
    const users = await within(primary).findByText('Users');

    const usersLink = users.closest('.shell-nav__link');
    expect(usersLink).toHaveAttribute('aria-disabled', 'true');
    expect(usersLink).toHaveAttribute('title', navDemoRestrictedMessage());
    // The group is visible but its items are not navigable links.
    expect(users.closest('a')).toBeNull();
    // A lock glyph reads the state at a glance (no hover required).
    expect(usersLink?.querySelector('.shell-nav__link-lock')).not.toBeNull();

    // The AI entries are locked the same way - present but not links.
    const promptTemplates = within(primary).getByText('Prompt templates');
    expect(promptTemplates.closest('a')).toBeNull();
    expect(promptTemplates.closest('.shell-nav__link')).toHaveAttribute(
      'title',
      navDemoRestrictedMessage()
    );
  });

  it('keeps the admin areas live for an admin in demo mode (#1379)', async () => {
    const demoApiClient = createMockApiClient({
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
    });
    renderShell({ pathname: '/', apiClient: demoApiClient });

    const primary = screen.getByRole('navigation', { name: 'Primary' });
    // Admin keeps navigable links even in demo mode.
    const promptTemplates = await within(primary).findByText('Prompt templates');
    expect(promptTemplates.closest('a')).toHaveAttribute('href', '/ai/prompt-templates');
  });

  it('shows the demo-mode pill for a viewer session in demo mode (#1468, #4526)', async () => {
    const viewerAdapter = createAuthenticatedSessionAdapter({
      id: 'u2',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: [],
      analyticsConsent: true,
    });
    const demoApiClient = createMockApiClient({
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
    });
    renderShell({ pathname: '/', apiClient: demoApiClient, sessionAdapter: viewerAdapter });

    // The notice is a top-bar pill since #4526; its sentence opens in a popover.
    await userEvent.click(await screen.findByRole('button', { name: 'Demo: view only' }));
    expect(await screen.findByRole('note', { name: 'Demo mode notice' })).toBeInTheDocument();
  });

  it('hides the demo-mode pill for an admin session in demo mode (#1468, #4526)', async () => {
    const demoApiClient = createMockApiClient({
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
    });
    renderShell({ pathname: '/', apiClient: demoApiClient });

    // Wait for the demo-mode config to resolve (same signal the sibling
    // nav-lock tests use) before asserting the banner's absence. Scoped to
    // the primary nav — desktop + mobile drawer both render the label.
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    await within(primary).findByText('Prompt templates');
    expect(screen.queryByRole('button', { name: 'Demo: view only' })).toBeNull();
    expect(screen.queryByRole('note', { name: 'Demo mode notice' })).toBeNull();
  });

  it('never renders an analytics status or opt-out in the demo notice (#1938)', async () => {
    const viewerAdapter = createAuthenticatedSessionAdapter({
      id: 'u2',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: [],
      analyticsConsent: true,
    });
    const demoApiClient = createMockApiClient({
      system: {
        getConfig: vi.fn().mockResolvedValue({
          demoMode: true,
          demoIntegrations: { posthog: { key: 'phc_abc', host: 'https://eu.posthog.com' } },
        }),
      },
    });
    renderShell({ pathname: '/', apiClient: demoApiClient, sessionAdapter: viewerAdapter });

    await userEvent.click(await screen.findByRole('button', { name: 'Demo: view only' }));
    expect(await screen.findByRole('note', { name: 'Demo mode notice' })).toBeInTheDocument();
    expect(screen.queryByText('Analytics on.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disable' })).not.toBeInTheDocument();
  });

  it('uses "Connections" as the nav label (not "Integrations")', () => {
    renderShell({ pathname: '/' });
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(primary).getByText('Connections')).toBeInTheDocument();
    expect(within(primary).queryByText('Integrations')).toBeNull();
  });

  it('should mark Bundles, not Products, active on a bundles page (#4559)', () => {
    renderShell({ pathname: '/products/bundles/new' });
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    const bundles = within(primary).getByText('Bundles').closest('a');
    const products = within(primary).getByText('Products').closest('a');
    expect(bundles).toHaveAttribute('href', '/products/bundles');
    expect(bundles).toHaveClass('shell-nav__link--active');
    expect(products).toHaveAttribute('href', '/products');
    expect(products).not.toHaveClass('shell-nav__link--active');
    expect(products).not.toHaveAttribute('aria-current');
  });

  it('should keep Products active on a product page (#4559)', () => {
    renderShell({ pathname: '/products/p-1' });
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(primary).getByText('Products').closest('a')).toHaveClass(
      'shell-nav__link--active'
    );
    expect(within(primary).getByText('Bundles').closest('a')).not.toHaveClass(
      'shell-nav__link--active'
    );
  });

  it('does not render any "Live" pill on live nav items', () => {
    renderShell({ pathname: '/' });
    const primary = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(primary).queryByText('Live')).toBeNull();
  });

  it('shows a breadcrumb reflecting the current route', () => {
    renderShell({ pathname: '/connections' });
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByText('Administration')).toBeInTheDocument();
    expect(within(crumbs).getByText('Connections')).toBeInTheDocument();
  });

  it('falls back to an OpenLinker crumb for unknown routes', () => {
    renderShell({ pathname: '/totally-not-a-route' });
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByText('OpenLinker')).toBeInTheDocument();
  });

  it('exposes a hamburger trigger for the mobile drawer', () => {
    renderShell({ pathname: '/' });
    expect(screen.getByRole('button', { name: 'Open menu' })).toBeInTheDocument();
  });

  it('should not render a native searchbox role — cmdk uses a text input (#333)', () => {
    // Regression for #220: the topbar previously rendered an <Input type="search">
    // with no handler. The command palette (#333) uses cmdk's <input type="text">,
    // which does not carry the implicit "searchbox" ARIA role, so this guard stays valid.
    renderShell({ pathname: '/' });
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('renders the child page content', () => {
    renderShell({ pathname: '/' });
    expect(screen.getByTestId('page-content')).toHaveTextContent('Page content');
  });

  it('shows the ⌘K command palette trigger in the topbar', () => {
    renderShell({ pathname: '/' });
    const search = screen.getByRole('button', { name: /open command palette/i });
    expect(search).toBeInTheDocument();
    expect(search.textContent).toMatch(/⌘K/);
  });

  it('renders count badges from useNavCounts once queries settle', async () => {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]),
      },
      orders: {
        list: vi.fn().mockResolvedValue({ items: [], total: 37, limit: 1, offset: 0 }),
      },
    });

    renderShell({ apiClient });

    const primary = screen.getByRole('navigation', { name: 'Primary' });
    await waitFor(() => {
      expect(within(primary).getByText('37')).toBeInTheDocument();
      expect(within(primary).getByText('2')).toBeInTheDocument();
    });
  });

  it('exposes a user chip that opens an account menu with sign out and theme toggle', async () => {
    const user = userEvent.setup();
    renderShell({ pathname: '/' });

    const trigger = await screen.findByRole('button', { name: /Account menu for/i });
    await user.click(trigger);

    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    // Theme and the other appearance controls sit one level down.
    expect(screen.queryByRole('radiogroup', { name: 'Theme' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /^Appearance/ }));
    expect(await screen.findByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
  });

  it('should switch the background glow off from the appearance panel', async () => {
    const user = userEvent.setup();
    renderShell({ pathname: '/' });

    await user.click(await screen.findByRole('button', { name: /Account menu for/i }));
    await user.click(await screen.findByRole('menuitem', { name: /^Appearance/ }));
    const glow = await screen.findByRole('radiogroup', { name: 'Background glow' });
    await user.click(within(glow).getByRole('radio', { name: 'Off' }));

    expect(window.localStorage.getItem('openlinker-background-glow')).toBe('off');
    expect(screen.getByTestId('dashboard-glow')).toHaveClass('dashboard-glow--off');
    window.localStorage.removeItem('openlinker-background-glow');
  });

  it('should slide back to the main view and return focus to the Appearance row', async () => {
    const user = userEvent.setup();
    renderShell({ pathname: '/' });

    await user.click(await screen.findByRole('button', { name: /Account menu for/i }));
    await user.click(await screen.findByRole('menuitem', { name: /^Appearance/ }));
    const back = await screen.findByRole('button', { name: 'Back' });
    // The main view leaves once its slide-out ends.
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Sign out' })).not.toBeInTheDocument()
    );

    await user.click(back);

    const row = await screen.findByRole('menuitem', { name: /^Appearance/ });
    await waitFor(() => expect(row).toHaveFocus());
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('should step back from Appearance on Escape instead of closing the menu', async () => {
    const user = userEvent.setup();
    renderShell({ pathname: '/' });

    await user.click(await screen.findByRole('button', { name: /Account menu for/i }));
    await user.click(await screen.findByRole('menuitem', { name: /^Appearance/ }));
    await screen.findByRole('button', { name: 'Back' });

    await user.keyboard('{Escape}');

    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('should offer the language in the account menu, not in the sidebar (#4021)', async () => {
    const user = userEvent.setup();
    renderShell({ pathname: '/' });

    expect(screen.queryByRole('button', { name: /^Language:/ })).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /Account menu for/i }));

    const language = await screen.findByRole('listbox', { name: 'Language' });
    expect(within(language).getByRole('option', { name: /English/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    // First section of the menu, above the appearance panel's row.
    const appearance = screen.getByRole('menuitem', { name: /^Appearance/ });
    expect(
      language.compareDocumentPosition(appearance) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('opens the mobile drawer when the hamburger is clicked', async () => {
    renderShell({ pathname: '/' });

    const drawer = getDrawer();
    expect(drawer.open).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(drawer.open).toBe(true);

    const mobileNav = screen.getByRole('navigation', { name: 'Primary (mobile)' });
    // `/orders` is role-gated (#3221) on `session.user?.role`, which resolves
    // asynchronously (`SessionProvider` starts at `isReady: false`) — a bare
    // synchronous `getByText` right after the click can race that resolution
    // and see the item hidden. `findByText` waits for it, matching the
    // pattern already used elsewhere in this file for role-gated content.
    expect(await within(mobileNav).findByText('Orders')).toBeInTheDocument();
  });

  it('closes the drawer when the Close button is clicked', async () => {
    renderShell({ pathname: '/' });

    const drawer = getDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(drawer.open).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    // The drawer stays open while it slides out (#4554), then closes.
    expect(drawer).toHaveAttribute('data-closing');
    await waitFor(() => expect(drawer.open).toBe(false));
  });

  it('should close the drawer with the same exit when Escape is pressed', async () => {
    renderShell({ pathname: '/' });

    const drawer = getDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));

    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(drawer, cancel);

    expect(cancel.defaultPrevented).toBe(true);
    expect(drawer).toHaveAttribute('data-closing');
    await waitFor(() => expect(drawer.open).toBe(false));
  });

  it('should close the drawer when the backdrop is pressed and released', async () => {
    renderShell({ pathname: '/' });
    const drawer = getDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));

    // A backdrop hit lands on the dialog itself, outside its box.
    fireEvent.pointerDown(drawer, { clientX: 9999, clientY: 9999 });
    fireEvent.click(drawer, { clientX: 9999, clientY: 9999 });

    expect(drawer).toHaveAttribute('data-closing');
    await waitFor(() => expect(drawer.open).toBe(false));
  });

  it('should keep the drawer open when a click lands inside the panel', () => {
    renderShell({ pathname: '/' });
    const drawer = getDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));

    const inner = drawer.querySelector('.shell-drawer__inner');
    if (!(inner instanceof HTMLElement)) {
      throw new Error('drawer panel not found');
    }
    fireEvent.pointerDown(inner);
    fireEvent.click(inner);

    expect(drawer.open).toBe(true);
  });

  it('should keep the drawer open when a selection drag is released over the backdrop', () => {
    renderShell({ pathname: '/' });
    const drawer = getDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));

    const inner = drawer.querySelector('.shell-drawer__inner');
    if (!(inner instanceof HTMLElement)) {
      throw new Error('drawer panel not found');
    }
    // Pressed inside, released outside: the click reaches the dialog itself.
    fireEvent.pointerDown(inner);
    fireEvent.click(drawer, { clientX: 9999, clientY: 9999 });

    expect(drawer.open).toBe(true);
  });

  it('should show the down scroll arrow only while the menu has more below', async () => {
    renderShell({ pathname: '/' });
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const wrapper = nav.parentElement;
    if (!wrapper) {
      throw new Error('scroll wrapper not found');
    }
    expect(wrapper).not.toHaveAttribute('data-scroll-down');

    Object.defineProperty(nav, 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(nav, 'clientHeight', { configurable: true, value: 400 });
    fireEvent.scroll(nav);

    await waitFor(() => expect(wrapper).toHaveAttribute('data-scroll-down'));
    expect(wrapper).not.toHaveAttribute('data-scroll-up');
  });

  it('closes the drawer when the route changes externally', async () => {
    function Redirector({ to }: { to: string }): ReactElement {
      const navigate = useNavigate();
      return (
        <button
          type="button"
          data-testid="go"
          onClick={() => {
            void navigate(to);
          }}
        >
          go
        </button>
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const adapter = createAuthenticatedSessionAdapter();
    const apiClient = createMockApiClient();

    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: (
            <AppShell>
              <Outlet />
            </AppShell>
          ),
          children: [
            { index: true, handle: dashboardCrumb, element: <Redirector to="/orders" /> },
            { path: 'orders', element: PAGE_CONTENT },
          ],
        },
      ],
      { initialEntries: ['/'] }
    );

    render(
      <ThemeProvider>
        <LocaleProvider locale="en">
          <SessionProvider adapter={adapter}>
            <ToastProvider>
              <ApiClientProvider client={apiClient}>
                <QueryClientProvider client={queryClient}>
                  <RouterProvider router={router} />
                </QueryClientProvider>
              </ApiClientProvider>
            </ToastProvider>
          </SessionProvider>
        </LocaleProvider>
      </ThemeProvider>
    );

    const drawer = getDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(drawer.open).toBe(true);

    act(() => {
      fireEvent.click(screen.getByTestId('go'));
    });

    await waitFor(() => expect(drawer.open).toBe(false));
  });

  describe('variant F submenus and pins (#4551)', () => {
    function attentionApi(): ApiClient {
      return createMockApiClient({
        orders: {
          list: vi.fn().mockResolvedValue({ items: [], total: 37, limit: 1, offset: 0 }),
          statusSummary: vi.fn().mockResolvedValue({
            total: 40,
            awaitingMapping: 3,
            needsAttention: 0,
            synced: 37,
            awaitingDispatch: 0,
          }),
          slaSummary: vi
            .fn()
            .mockResolvedValue({ total: 40, onTrack: 37, atRisk: 2, overdue: 1, none: 0 }),
        },
      });
    }

    function primaryNav(): HTMLElement {
      return screen.getByRole('navigation', { name: 'Primary' });
    }

    // Queried afresh each time: the section moves once the session resolves
    // and the top block appears above it.
    function pinnedSection(): HTMLElement {
      const section = within(primaryNav()).getByText('Pinned').closest('section');
      if (!section) throw new Error('pinned section not found');
      return section;
    }

    it('should navigate and open the submenu when the parent name is clicked', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      const toggle = await within(primaryNav()).findByRole('button', { name: 'Expand: Orders' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      const name = toggle.previousElementSibling as HTMLElement;
      expect(name).toHaveAttribute('href', '/orders');
      await user.click(name);

      expect(
        within(primaryNav()).getByRole('button', { name: 'Collapse: Orders' })
      ).toHaveAttribute('aria-expanded', 'true');
      expect(name).toHaveAttribute('aria-current', 'page');
      expect(name).toHaveClass('shell-nav__link--active');
    });

    it('should toggle the submenu from the chevron without navigating', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      const toggle = await within(primaryNav()).findByRole('button', { name: 'Expand: Orders' });
      const body = document.getElementById(toggle.getAttribute('aria-controls') ?? '');

      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(body).not.toHaveAttribute('inert');
      // Still on Connections: the chevron only opens.
      expect(within(primaryNav()).getByText('Connections').closest('a')).toHaveAttribute(
        'aria-current',
        'page'
      );

      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(body).toHaveAttribute('inert');
    });

    it('should open the submenu holding the current page, marking only that page', async () => {
      renderShell({ pathname: '/orders/failed' });
      const toggle = await within(primaryNav()).findByRole('button', { name: 'Collapse: Orders' });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const failed = within(primaryNav()).getByText('Failed').closest('a');
      expect(failed).toHaveClass('shell-nav__link--active');
      expect(toggle.previousElementSibling).not.toHaveClass('shell-nav__link--active');
    });

    it('should roll the children’s attention counts up into a closed parent, never totals', async () => {
      const user = userEvent.setup();
      renderShell({ apiClient: attentionApi(), pathname: '/connections' });
      const toggle = await within(primaryNav()).findByRole('button', { name: 'Expand: Orders' });
      const name = toggle.previousElementSibling as HTMLElement;

      // Closed: failed 3 + dispatch risk 1 + 2 = 6, and the 37 total stays out.
      await waitFor(() => expect(name).toHaveTextContent('6'));
      expect(name).not.toHaveTextContent('37');

      await user.click(toggle);
      // Open: the children show their own counts and the parent its total.
      expect(name).toHaveTextContent('37');
      const failed = within(primaryNav()).getByText('Failed').closest('a');
      const atRisk = within(primaryNav()).getByText('At risk').closest('a');
      expect(failed).toHaveTextContent('3');
      expect(atRisk).toHaveTextContent('3');
      expect(failed?.querySelector('.shell-nav__link-count--alert')).not.toBeNull();
    });

    it('should list the default pins the session can open, and skip the ones it cannot', async () => {
      // A viewer holds no `bench:read`, so the default Pack bench pin is not shown.
      const viewerAdapter = createAuthenticatedSessionAdapter({
        id: 'u2',
        username: 'viewer',
        email: 'viewer@example.com',
        role: 'viewer',
        permissions: ['orders:read', 'fulfillment:read'],
        analyticsConsent: true,
      });
      renderShell({ pathname: '/connections', sessionAdapter: viewerAdapter });
      await waitFor(() =>
        expect(within(pinnedSection()).getByText('Failed orders')).toBeInTheDocument()
      );
      expect(within(pinnedSection()).queryByText('Pack bench')).toBeNull();
    });

    it('should pin an entry and keep it across a reload', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      // Customers: a top-level leaf, so its pin shows without opening a submenu.
      await user.click(await within(primaryNav()).findByRole('button', { name: 'Pin: Customers' }));

      const stored = JSON.parse(window.localStorage.getItem('ol.nav.pins.v1') ?? '[]') as string[];
      expect(stored).toContain('/customers');

      cleanup();
      renderShell({ pathname: '/connections' });
      await waitFor(() =>
        expect(within(pinnedSection()).getByText('Customers')).toBeInTheDocument()
      );
      expect(
        within(primaryNav()).getAllByRole('button', { name: 'Unpin: Customers' })
      ).toHaveLength(2);
    });

    it('should remember an opened submenu across a reload', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      await user.click(
        await within(primaryNav()).findByRole('button', { name: 'Expand: Products' })
      );
      expect(JSON.parse(window.localStorage.getItem('ol.nav.open.v1') ?? '[]')).toContain(
        'products'
      );

      cleanup();
      renderShell({ pathname: '/connections' });
      expect(
        await within(primaryNav()).findByRole('button', { name: 'Collapse: Products' })
      ).toHaveAttribute('aria-expanded', 'true');
    });

    it('should not store the submenu it opened for the current page', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/orders/failed' });
      await within(primaryNav()).findByRole('button', { name: 'Collapse: Orders' });
      await user.click(within(primaryNav()).getByRole('button', { name: 'Expand: Products' }));

      const stored = JSON.parse(window.localStorage.getItem('ol.nav.open.v1') ?? '[]') as string[];
      expect(stored).toContain('products');
      expect(stored).not.toContain('orders');
    });

    it('should mark only the row in its own place as current when that page is pinned', async () => {
      renderShell({ pathname: '/orders/failed' });
      await waitFor(() =>
        expect(within(pinnedSection()).getByText('Failed orders')).toBeInTheDocument()
      );

      const current = primaryNav().querySelectorAll('[aria-current="page"]');
      expect(current).toHaveLength(1);
      expect(within(pinnedSection()).getByText('Failed orders').closest('a')).not.toHaveClass(
        'shell-nav__link--active'
      );
    });
  });

  describe('folding sidebar, groups and pinned submenus (#4725)', () => {
    const stored = (key: string): string[] =>
      JSON.parse(window.localStorage.getItem(key) ?? '[]') as string[];
    const primaryNav = (): HTMLElement => screen.getByRole('navigation', { name: 'Primary' });
    const foldButton = (): HTMLElement => screen.getByRole('button', { name: 'Side menu' });
    const fold = (): void => {
      fireEvent.click(foldButton());
    };
    const iconOf = (id: string): HTMLElement => {
      const control = primaryNav().querySelector<HTMLElement>(
        `[data-rail-item="${id}"] .shell-nav__link`
      );
      if (!control) throw new Error(`no strip icon for ${id}`);
      return control;
    };

    it('should fold to the icon strip and stay folded across a reload', async () => {
      const { container } = renderShell({ pathname: '/connections' });
      expect(container.querySelector('.shell')).toHaveAttribute('data-sidebar', 'wide');
      fold();
      expect(container.querySelector('.shell')).toHaveAttribute('data-sidebar', 'strip');
      expect(foldButton()).toHaveAttribute('aria-expanded', 'false');

      cleanup();
      renderShell({ pathname: '/connections' });
      expect(foldButton()).toHaveAttribute('aria-expanded', 'false');
      fold();
      expect(foldButton()).toHaveAttribute('aria-expanded', 'true');
      expect(window.localStorage.getItem('ol.nav.collapsed.v1')).toBe('false');
    });

    it('should keep the fold button, its name and its focus, and describe the next step', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      await within(primaryNav()).findByText('Failed orders');
      const button = foldButton();
      act(() => button.focus());
      await waitFor(() => expect(button).toHaveAccessibleDescription('Collapse menu'));
      await user.keyboard('{Enter}');
      expect(foldButton()).toBe(button);
      expect(button).toHaveFocus();
    });

    it('should say on the strip icon that its menu is open', async () => {
      renderShell({ pathname: '/connections' });
      await within(primaryNav()).findByText('Failed orders');
      fold();
      // Diagnostics has no page of its own, so its icon is a button.
      const icon = iconOf('diagnostics');
      expect(icon).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(icon);
      const menu = await screen.findByRole('menu');
      expect(icon).toHaveAttribute('aria-expanded', 'true');
      expect(icon).toHaveAttribute('aria-controls', menu.id);
    });

    it('should open a submenu on the first tap, also when the click does not say it was a touch', async () => {
      renderShell({ pathname: '/connections' });
      await within(primaryNav()).findByRole('button', { name: 'Expand: Products' });
      fold();
      const icon = iconOf('products');
      fireEvent.pointerDown(icon, { pointerType: 'touch' });
      expect(fireEvent(icon, new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(
        false
      );
      expect(await screen.findByRole('menu')).toBeInTheDocument();
      expect(icon).not.toHaveAttribute('aria-current');
    });

    it('should open a submenu beside its icon from the keyboard and pin a page there', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      await within(primaryNav()).findByRole('button', { name: 'Expand: Products' });
      fold();
      act(() => iconOf('products').focus());
      await user.keyboard('{ArrowRight}');

      const menu = await screen.findByRole('menu');
      const pages = within(menu).getAllByRole('menuitem');
      expect(pages[0]).toHaveAttribute('href', '/products');
      expect(pages.length).toBeGreaterThan(1);

      await user.click(within(menu).getByRole('menuitemcheckbox', { name: 'Pin: Products' }));
      expect(stored('ol.nav.pins.v1')).toContain('menu:products');
      expect(
        within(menu).getByRole('menuitemcheckbox', { name: 'Unpin: Products' })
      ).toHaveAttribute('aria-checked', 'true');
    });

    it('should list the pins behind the star while folded', async () => {
      renderShell({ pathname: '/connections' });
      await within(primaryNav()).findByText('Failed orders');
      fold();
      fireEvent.click(iconOf('pins'));
      const menu = await screen.findByRole('menu');
      expect(within(menu).getByRole('menuitem', { name: /Failed orders/ })).toHaveAttribute(
        'href',
        '/orders/failed'
      );
    });

    it('should show the organisation, the user and sign out behind the account icon', async () => {
      renderShell({ pathname: '/connections' });
      await within(primaryNav()).findByText('Failed orders');
      fold();
      const account = document.querySelector<HTMLElement>('[data-rail-item="account"] button');
      expect(account).not.toBeNull();
      if (account) fireEvent.click(account);
      const menu = await screen.findByRole('menu');
      expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
      expect(menu.querySelector('.shell-user-chip__menu-email')).not.toBeEmptyDOMElement();
    });

    it('should pin a whole submenu, and never the top block', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      await user.click(await within(primaryNav()).findByRole('button', { name: 'Pin: Products' }));
      expect(stored('ol.nav.pins.v1')).toContain('menu:products');
      // Its copy among the pins opens on its own.
      expect(
        within(primaryNav()).getAllByRole('button', { name: 'Expand: Products' })
      ).toHaveLength(2);

      for (const name of ['Start', 'Analytics']) {
        expect(within(primaryNav()).queryByRole('button', { name: `Pin: ${name}` })).toBeNull();
      }
    });

    it('should start with every group open and remember a closed one', async () => {
      const user = userEvent.setup();
      renderShell({ pathname: '/connections' });
      const catalog = await within(primaryNav()).findByRole('button', { name: 'Catalog' });
      for (const name of ['Pinned', 'Sales', 'Catalog', 'Warehouse & shipping', 'Administration']) {
        expect(within(primaryNav()).getByRole('button', { name })).toHaveAttribute(
          'aria-expanded',
          'true'
        );
      }
      await user.click(catalog);
      expect(catalog).toHaveAttribute('aria-expanded', 'false');
      expect(document.getElementById(catalog.getAttribute('aria-controls') ?? '')).toHaveAttribute(
        'inert'
      );

      cleanup();
      renderShell({ pathname: '/connections' });
      expect(
        await within(primaryNav()).findByRole('button', { name: 'Catalog' })
      ).toHaveAttribute('aria-expanded', 'false');
    });

    it('should leave the phone drawer with plain headings and no star on a submenu', async () => {
      renderShell({ pathname: '/connections' });
      await within(primaryNav()).findByRole('button', { name: 'Catalog' });
      fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
      const drawer = within(getDrawer());
      expect(drawer.getByText('Catalog')).toBeInTheDocument();
      expect(drawer.queryByRole('button', { name: 'Catalog' })).toBeNull();
      expect(drawer.queryByRole('button', { name: 'Pin: Products' })).toBeNull();
    });
  });

  describe('open-source link demo events (#1790)', () => {
    it('renders the "View on GitHub" link in demo mode and fires demo_opensource_link_clicked on click', async () => {
      const demoApiClient = createMockApiClient({
        system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
      });
      renderShell({ pathname: '/', apiClient: demoApiClient });

      const user = userEvent.setup();
      const links = await screen.findAllByRole('link', { name: /View on GitHub/ });
      expect(links.length).toBeGreaterThan(0);
      expect(links[0]).toHaveAttribute('href', 'https://github.com/openlinker-project/openlinker');

      await user.click(links[0]);

      expect(captureDemoEvent).toHaveBeenCalledWith('demo_opensource_link_clicked', {
        location: 'sidebar_footer',
      });
    });

    it('keeps the link in the account menu while the sidebar is folded', async () => {
      captureDemoEvent.mockClear();
      renderShell({
        pathname: '/',
        apiClient: createMockApiClient({
          system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
        }),
      });
      await screen.findAllByRole('link', { name: /View on GitHub/ });
      fireEvent.click(screen.getByRole('button', { name: 'Side menu' }));
      const account = document.querySelector<HTMLElement>('[data-rail-item="account"] button');
      if (!account) throw new Error('no account icon');
      fireEvent.click(account);

      const link = await screen.findByRole('menuitem', { name: /View on GitHub/ });
      expect(link).toHaveAttribute('href', 'https://github.com/openlinker-project/openlinker');
      fireEvent.click(link);
      expect(captureDemoEvent).toHaveBeenCalledWith('demo_opensource_link_clicked', {
        location: 'sidebar_footer',
      });
    });

    it('does not render the "View on GitHub" link outside demo mode', async () => {
      renderShell({ pathname: '/' });

      // Wait for the (non-demo) system config to resolve before asserting absence.
      const primary = screen.getByRole('navigation', { name: 'Primary' });
      await within(primary).findByText('Prompt templates');
      expect(screen.queryByRole('link', { name: /View on GitHub/ })).toBeNull();
    });
  });
});
