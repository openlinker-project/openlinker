// SCRATCH - untracked. The REAL OpenLinker chrome around a mockup page: AppProviders + AppShell, exactly what
// the app renders after login (sidebar, top bar, breadcrumbs, theme toggle, nav counts). Data comes from
// ./mock-api, which main.tsx imports first. Never redraw a fake top bar or sidebar: a mockup that drifts
// from the real chrome misleads the reviewer about where the change sits.
import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from 'react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';

import { AppShell } from '../app/app-shell';
import { AppProviders } from '../app/providers/app-providers';

const Page = createContext<ReactNode>(null);
function PageOutlet(): ReactElement { return <>{useContext(Page)}</>; }

/** A route's `handle.crumb`: `page` is an `app.pages` key (translated by the shell), `title` is literal text. */
export type Crumb = { group: string; title: string } | { group: string; page: string };

export interface RealShellProps {
  /** URL the app pretends to be on: drives the active sidebar item. */
  path: string;
  /** Breadcrumb in the top bar, as the real route's `handle.crumb` would give it. */
  crumb: Crumb;
  /**
   * Optional: other pages the reader can click to in the sidebar, each with its own breadcrumb. The shell
   * stays mounted across them (a layout route), so sidebar state survives a click. Without it every URL
   * shows `crumb`.
   */
  pages?: { path: string; crumb: Crumb }[];
  children: ReactNode;
}

export function RealShell({ path, crumb, pages, children }: RealShellProps): ReactElement {
  const router = useMemo(
    () => createMemoryRouter(
      pages
        ? [{
            element: <AppShell><Outlet /></AppShell>,
            children: [
              ...pages.map((p) => ({ path: p.path, handle: { crumb: p.crumb }, element: <PageOutlet /> })),
              { path: '*', handle: { crumb }, element: <PageOutlet /> },
            ],
          }]
        : [{ path: '*', handle: { crumb }, element: <AppShell><PageOutlet /></AppShell> }],
      { initialEntries: [path] },
    ),
    // A new path or crumb is a new page: rebuild the router so the active nav item follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pages is static per mockup
    [path, JSON.stringify(crumb)],
  );
  return <AppProviders><Page.Provider value={children}><RouterProvider router={router} /></Page.Provider></AppProviders>;
}

/** Providers alone (no chrome), for document views that still use shared/ui components needing toasts etc. */
export function Providers({ children }: { children: ReactNode }): ReactElement {
  return <AppProviders>{children}</AppProviders>;
}
