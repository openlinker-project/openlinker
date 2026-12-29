import { render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../../shared/i18n';
import { PageLoadError } from './page-load-error';
import type { PublishedBuild } from './published-build';

const published = vi.hoisted((): { newer: PublishedBuild | null } => ({ newer: null }));
vi.mock('./published-build', () => ({
  checkPublishedBuild: (): Promise<void> => Promise.resolve(),
  getNewerBuild: (): PublishedBuild | null => published.newer,
  subscribeToNewerBuild: (): (() => void) => (): void => undefined,
}));

function mount(path: string): void {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: (
          <>
            <nav>menu</nav>
            <Outlet />
          </>
        ),
        children: [
          {
            errorElement: <PageLoadError />,
            children: [
              {
                path: 'broken',
                lazy: () => Promise.reject(new Error('Failed to fetch dynamically imported module')),
              },
              {
                path: 'gone',
                loader: () => {
                  throw new Response(null, { status: 404 });
                },
                element: null,
              },
              { index: true, element: 'home' },
            ],
          },
        ],
      },
    ],
    { initialEntries: ['/'] },
  );
  render(
    <LocaleProvider>
      <RouterProvider router={router} />
    </LocaleProvider>,
  );
  void router.navigate(path);
}

describe('PageLoadError', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    published.newer = null;
    vi.restoreAllMocks();
  });

  it('should replace only the page, so the menu stays', async () => {
    mount('/broken');
    expect(await screen.findByText("This page won't open")).toBeInTheDocument();
    expect(screen.getByText('menu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.queryByText(/dynamically imported module/)).toBeNull();
  });

  it('should say the page needs the new version when one is known', async () => {
    published.newer = { buildId: 'bbb222', version: '1.1.0' };
    mount('/broken');
    expect(await screen.findByText('This page now needs the new version')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.queryByText("This page won't open")).toBeNull();
  });

  it('should not suggest a refresh for an address that does not exist', async () => {
    mount('/gone');
    expect(await screen.findByText('There is no such page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });
});
