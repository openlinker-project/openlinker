/**
 * Shell <-> pack bench handover motion (#4340)
 *
 * Going from an app page to `/bench` (and back) swaps two layouts: `AppShell`
 * with its sidebar for `BenchAppLayout` without one. Without help that is a
 * jump - the sidebar vanishes, the "Back to the app" button pops in after the
 * brand and pushes the crumbs and the search sideways, the bench-only status
 * appears and the bench columns replace the page in one frame.
 *
 * The handover runs as a view transition, started by React Router itself
 * (`viewTransition: true`), so the "before" snapshot is taken only once the
 * destination route's code has loaded: a cold `/bench` chunk never freezes the
 * screen while it downloads.
 *
 * Two pieces, both here so they cannot drift apart:
 *
 * - `installShellHandoverMotion` asks for the transition on every navigation
 *   that crosses the bench boundary, whatever started it (the sidebar entry,
 *   the back button, the crumbs, the command palette, the account menu), by
 *   wrapping the router's own `navigate`. Every `<Link>`, `<NavLink>` and
 *   `useNavigate()` in a data router goes through that one method.
 * - `useShellHandoverMarker` (mounted by both layouts) sets
 *   `<html data-vt="shell">` for exactly as long as React Router reports the
 *   transition running. The stylesheet names the shell's parts only under
 *   that marker, so the bench's own in-page transitions (`vt('item')`,
 *   `vt('parcel')`) never see them, and the page root is never animated as a
 *   whole.
 *
 * Nothing is requested where the API is missing or the user prefers reduced
 * motion: the navigation then happens exactly as before, instantly.
 *
 * @module app
 */
import { useContext, useLayoutEffect } from 'react';
import { UNSAFE_ViewTransitionContext, parsePath, type createBrowserRouter } from 'react-router-dom';

type AppRouter = ReturnType<typeof createBrowserRouter>;
type RouterNavigate = AppRouter['navigate'];

/** The value `<html data-vt>` carries while a shell handover runs. */
export const SHELL_HANDOVER_VT = 'shell';

export interface ShellHandoverPaths {
  /** True for the pack bench's own path. */
  readonly isBenchPath: (pathname: string) => boolean;
  /** True for a page that renders under neither layout (sign-in, consent, ...). */
  readonly isOutsideShell: (pathname: string) => boolean;
}

/** A navigation from `from` to `to` swaps `AppShell` and the bench layout. */
export function crossesBenchBoundary(
  from: string,
  to: string,
  paths: ShellHandoverPaths
): boolean {
  if (paths.isOutsideShell(from) || paths.isOutsideShell(to)) return false;
  return paths.isBenchPath(from) !== paths.isBenchPath(to);
}

function canAnimate(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as Document & { startViewTransition?: unknown };
  if (typeof doc.startViewTransition !== 'function') return false;
  return !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
}

/** The absolute pathname a navigation targets, or null when it cannot be told without resolving. */
function targetPathname(to: unknown): string | null {
  if (typeof to === 'string') {
    const pathname = parsePath(to).pathname;
    return pathname?.startsWith('/') === true ? pathname : null;
  }
  if (to !== null && typeof to === 'object' && 'pathname' in to) {
    const { pathname } = to as { pathname?: unknown };
    return typeof pathname === 'string' && pathname.startsWith('/') ? pathname : null;
  }
  return null;
}

/**
 * Wraps `router.navigate` so a navigation across the bench boundary runs as a
 * view transition. History steps (`navigate(-1)`), relative paths and calls
 * that already say `viewTransition` are passed through untouched.
 */
export function installShellHandoverMotion<R extends AppRouter>(
  router: R,
  paths: ShellHandoverPaths
): R {
  const navigate = router.navigate.bind(router) as (
    to: unknown,
    opts?: Record<string, unknown>
  ) => Promise<void>;
  const wrapped = (to: unknown, opts?: Record<string, unknown>): Promise<void> => {
    const pathname = targetPathname(to);
    if (
      pathname !== null &&
      opts?.viewTransition === undefined &&
      crossesBenchBoundary(router.state.location.pathname, pathname, paths) &&
      canAnimate()
    ) {
      return navigate(to, { ...opts, viewTransition: true });
    }
    return navigate(to, opts);
  };
  router.navigate = wrapped as RouterNavigate;
  return router;
}

/**
 * Keeps `<html data-vt="shell">` set while React Router runs a transition that
 * crosses the bench boundary. Mounted by both layouts: the one being left sets
 * the marker before the "before" snapshot, the one arriving keeps it through
 * the animation and clears it when the transition finishes. The cleanup on the
 * departing layout's unmount is re-set by the arriving one in the same commit.
 *
 * Reads the router's transition context directly rather than through
 * `useViewTransitionState`, which asserts a data router and would throw in the
 * layouts' unit tests; outside a data router the context simply reports no
 * transition.
 */
export function useShellHandoverMarker(isBenchPath: (pathname: string) => boolean): void {
  const transition = useContext(UNSAFE_ViewTransitionContext);
  const crossing =
    transition.isTransitioning &&
    isBenchPath(transition.currentLocation.pathname) !==
      isBenchPath(transition.nextLocation.pathname);
  useLayoutEffect(() => {
    if (!crossing) return undefined;
    const root = document.documentElement;
    root.dataset.vt = SHELL_HANDOVER_VT;
    return () => {
      if (root.dataset.vt === SHELL_HANDOVER_VT) delete root.dataset.vt;
    };
  }, [crossing]);
}

/** The bench's own path; shared by the router wrapper and both layouts' marker. */
export function isBenchPathname(pathname: string): boolean {
  return pathname === '/bench' || pathname.startsWith('/bench/');
}
