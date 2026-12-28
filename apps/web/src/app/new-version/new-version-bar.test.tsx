import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../../shared/i18n';

vi.mock('../../shared/config/build-id', () => ({ BUILD_ID: 'aaa111' }));
vi.mock('../../shared/config/app-version', () => ({ APP_VERSION: '1.0.0' }));

const NEWER = JSON.stringify({ buildId: 'bbb222', version: '1.1.0' });

type Router = ReturnType<typeof createMemoryRouter>;

/** Fresh modules each time: the published build is remembered at module level. */
async function mount(held = false): Promise<Router> {
  const { NewVersionBar } = await import('./new-version-bar');
  const Layout = (): ReactElement => (
    <div>
      <NewVersionBar held={held} />
      <Outlet />
    </div>
  );
  const router = createMemoryRouter([
    { element: <Layout />, children: [{ path: '/', element: 'one' }, { path: '/two', element: 'two' }] },
  ]);
  render(
    <LocaleProvider>
      <RouterProvider router={router} />
    </LocaleProvider>,
  );
  await settle();
  return router;
}

async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function serve(body: string): ReturnType<typeof vi.fn> {
  const mock = vi.fn(() => Promise.resolve(new Response(body, { status: 200 })));
  vi.stubGlobal('fetch', mock);
  return mock;
}

const bar = (): HTMLElement | null => screen.queryByTestId('new-version-bar');

describe('NewVersionBar', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should name the new version once another build is published', async () => {
    serve(NEWER);
    await mount();
    expect(bar()).toHaveTextContent('A new version of OpenLinker is available: v1.1.0');
  });

  it('should leave the number out when the new build carries the same one', async () => {
    serve(JSON.stringify({ buildId: 'bbb222', version: '1.0.0' }));
    await mount();
    expect(bar()).toHaveTextContent('A new version of OpenLinker is available');
    expect(bar()).not.toHaveTextContent('v1.0.0');
  });

  it.each([
    ['the running build', JSON.stringify({ buildId: 'aaa111', version: '1.0.0' })],
    ['index.html, as nginx answers for a missing file', '<!doctype html><html></html>'],
    ['JSON without a build id', '{"version":"9.9.9"}'],
    ['a build id that is not a string', '{"buildId":7}'],
  ])('should stay hidden when the answer is %s', async (_name, body) => {
    serve(body);
    await mount();
    await settle(60_000);
    expect(bar()).toBeNull();
  });

  it('should notice a release within five minutes', async () => {
    serve(JSON.stringify({ buildId: 'aaa111', version: '1.0.0' }));
    await mount();
    serve(NEWER);
    await settle(5 * 60_000 + 500);
    expect(bar()).not.toBeNull();
  });

  it('should wait for ten quiet seconds while the operator is working', async () => {
    serve(JSON.stringify({ buildId: 'aaa111', version: '1.0.0' }));
    await mount();
    serve(NEWER);
    await settle(5 * 60_000 - 1_000);
    fireEvent.keyDown(document.body, { key: 'a' });
    await settle(8_000);
    expect(bar()).toBeNull();
    fireEvent.wheel(document.body);
    await settle(9_000);
    expect(bar()).toBeNull();
    await settle(2_000);
    expect(bar()).not.toBeNull();
  });

  it('should not wait when the operator moves to another page', async () => {
    serve(JSON.stringify({ buildId: 'aaa111', version: '1.0.0' }));
    const router = await mount();
    serve(NEWER);
    await settle(5 * 60_000 - 1_000);
    fireEvent.pointerDown(document.body);
    await settle(2_000);
    expect(bar()).toBeNull();
    await act(() => router.navigate('/two'));
    await settle();
    expect(bar()).not.toBeNull();
  });

  it('should stay closed for this build and come back with the next one', async () => {
    serve(NEWER);
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
    await settle(60_000);
    expect(bar()).toBeNull();
    serve(JSON.stringify({ buildId: 'ccc333', version: '1.2.0' }));
    await settle(5 * 60_000 + 500);
    expect(bar()).toHaveTextContent('v1.2.0');
  });

  it('should not appear while it is held', async () => {
    serve(NEWER);
    await mount(true);
    await settle(60_000);
    expect(bar()).toBeNull();
  });

  it('should fetch the document past the cache before reloading', async () => {
    const fetchMock = serve(NEWER);
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await settle();
    expect(fetchMock).toHaveBeenLastCalledWith(
      window.location.href,
      expect.objectContaining({ cache: 'reload' }),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('should ask first when a form holds unsaved changes', async () => {
    const guard = (event: Event): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    try {
      serve(NEWER);
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
      await mount();
      await settle(200);
      expect(bar()).toHaveTextContent('Save your changes first');
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(screen.getByRole('dialog')).toHaveTextContent('You have unsaved changes');
      expect(reload).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh anyway' }));
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('beforeunload', guard);
    }
  });
});
