import { createElement, type ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNSAFE_ViewTransitionContext, type createBrowserRouter } from 'react-router-dom';

import {
  crossesBenchBoundary,
  installShellHandoverMotion,
  isBenchPathname,
  useShellHandoverMarker,
} from './shell-motion';

type AppRouter = ReturnType<typeof createBrowserRouter>;

const paths = {
  isBenchPath: isBenchPathname,
  isOutsideShell: (pathname: string): boolean => pathname === '/login',
};

function fakeRouter(pathname: string): { router: AppRouter; navigate: ReturnType<typeof vi.fn> } {
  const navigate = vi.fn(() => Promise.resolve());
  const router = { state: { location: { pathname } }, navigate } as unknown as AppRouter;
  return { router, navigate };
}

function setMotion({ api, reduced }: { api: boolean; reduced: boolean }): void {
  const doc = document as unknown as { startViewTransition?: unknown };
  if (api) doc.startViewTransition = vi.fn();
  else delete doc.startViewTransition;
  window.matchMedia = vi.fn(
    (query: string) => ({ matches: reduced && query.includes('reduce') }) as MediaQueryList
  );
}

describe('shell handover motion (#4340)', () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    setMotion({ api: true, reduced: false });
  });
  afterEach(() => {
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
    window.matchMedia = originalMatchMedia;
  });

  it('should treat only a move between the app and the bench as a handover', () => {
    expect(crossesBenchBoundary('/orders', '/bench', paths)).toBe(true);
    expect(crossesBenchBoundary('/bench', '/orders', paths)).toBe(true);
    expect(crossesBenchBoundary('/orders', '/products', paths)).toBe(false);
    expect(crossesBenchBoundary('/bench', '/bench', paths)).toBe(false);
    expect(crossesBenchBoundary('/bench', '/login', paths)).toBe(false);
  });

  it('should ask the router for a view transition when the navigation crosses the bench boundary', async () => {
    const { router, navigate } = fakeRouter('/orders');
    installShellHandoverMotion(router, paths);

    await router.navigate('/bench', { state: { from: '/orders' } });

    expect(navigate).toHaveBeenCalledWith('/bench', {
      state: { from: '/orders' },
      viewTransition: true,
    });
  });

  it('should leave a navigation inside the app untouched', async () => {
    const { router, navigate } = fakeRouter('/orders');
    installShellHandoverMotion(router, paths);

    await router.navigate({ pathname: '/products' });

    expect(navigate).toHaveBeenCalledWith({ pathname: '/products' }, undefined);
  });

  it('should not animate when the user prefers reduced motion', async () => {
    setMotion({ api: true, reduced: true });
    const { router, navigate } = fakeRouter('/bench');
    installShellHandoverMotion(router, paths);

    await router.navigate('/orders');

    expect(navigate).toHaveBeenCalledWith('/orders', undefined);
  });

  it('should not animate where the View Transitions API is missing', async () => {
    setMotion({ api: false, reduced: false });
    const { router, navigate } = fakeRouter('/bench');
    installShellHandoverMotion(router, paths);

    await router.navigate('/orders');

    expect(navigate).toHaveBeenCalledWith('/orders', undefined);
  });

  it('should pass history steps and relative paths through unchanged', async () => {
    const { router, navigate } = fakeRouter('/bench');
    installShellHandoverMotion(router, paths);

    await (router.navigate as unknown as (to: number) => Promise<void>)(-1);
    await router.navigate('orders');

    expect(navigate).toHaveBeenNthCalledWith(1, -1, undefined);
    expect(navigate).toHaveBeenNthCalledWith(2, 'orders', undefined);
  });

  it('should mark the root only while a transition across the bench boundary runs', () => {
    type Value = Parameters<typeof UNSAFE_ViewTransitionContext.Provider>[0]['value'];
    const running = (from: string, to: string): Value =>
      ({
        isTransitioning: true,
        flushSync: false,
        currentLocation: { pathname: from },
        nextLocation: { pathname: to },
      }) as unknown as Value;
    let value: Value = { isTransitioning: false };
    const wrapper = ({ children }: { children: ReactNode }): ReactNode =>
      createElement(UNSAFE_ViewTransitionContext.Provider, { value }, children);
    const { rerender, unmount } = renderHook(() => useShellHandoverMarker(isBenchPathname), {
      wrapper,
    });
    expect(document.documentElement.dataset.vt).toBeUndefined();

    value = running('/orders', '/products');
    rerender();
    expect(document.documentElement.dataset.vt).toBeUndefined();

    value = running('/orders', '/bench');
    rerender();
    expect(document.documentElement.dataset.vt).toBe('shell');

    value = { isTransitioning: false };
    rerender();
    expect(document.documentElement.dataset.vt).toBeUndefined();
    unmount();
  });

  it('should never clear a marker the bench set for its own transition', () => {
    document.documentElement.dataset.vt = 'parcel';
    const value = {
      isTransitioning: true,
      flushSync: false,
      currentLocation: { pathname: '/bench' },
      nextLocation: { pathname: '/orders' },
    } as unknown as Parameters<typeof UNSAFE_ViewTransitionContext.Provider>[0]['value'];
    const wrapper = ({ children }: { children: ReactNode }): ReactNode =>
      createElement(UNSAFE_ViewTransitionContext.Provider, { value }, children);
    const { unmount } = renderHook(() => useShellHandoverMarker(isBenchPathname), { wrapper });
    document.documentElement.dataset.vt = 'parcel';
    unmount();
    expect(document.documentElement.dataset.vt).toBe('parcel');
    delete document.documentElement.dataset.vt;
  });
});
