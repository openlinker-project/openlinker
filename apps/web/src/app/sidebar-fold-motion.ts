/**
 * Sidebar fold motion (#4725)
 *
 * Folding the sidebar to its icon strip (and back) changes the layout once and
 * animates the difference as a view transition, the way the pack bench handover
 * does (`shell-motion.ts`):
 *
 * - the menu's box and the icons travel as pictures. Rows keep their height in
 *   both states, so most icons do not move at all; the ones below an open
 *   submenu close its gap together;
 * - the page is live, not a picture. It widens for real: its right edge stays,
 *   its left edge follows the menu, so a table spreads its columns instead of
 *   sliding sideways.
 *
 * `<html data-vt="rail">` is set for exactly as long as this runs; the rules
 * are in `styles/app/77-sidebar-rail.css`.
 *
 * @module app
 */
import { flushSync } from 'react-dom';

export const SIDEBAR_FOLD_VT = 'rail';

interface RunningTransition {
  finished: Promise<void>;
  ready: Promise<void>;
  skipTransition: () => void;
}
type TransitionDocument = Document & {
  startViewTransition?: (update: () => void) => RunningTransition;
};

const FALLBACK_MS = 280;

/** A CSS time in milliseconds. The build's minifier writes `280ms` as `.28s`, so both units occur. */
export function cssTimeToMs(value: string): number {
  const match = /^\s*([\d.]+)(ms|s)\s*$/.exec(value);
  if (!match) return FALLBACK_MS;
  return Number(match[1]) * (match[2] === 's' ? 1000 : 1);
}

let running: RunningTransition | null = null;
let widening: Animation | null = null;

/** Names the icons in view, so each travels on its own; one scrolled away must not fly over the page. */
function nameVisibleIcons(): SVGElement[] {
  const nav = document.querySelector('.shell-sidebar .shell-nav')?.getBoundingClientRect();
  if (!nav) return [];
  const seen = new Set<string>();
  const named: SVGElement[] = [];
  const icons = document.querySelectorAll<SVGElement>(
    '.shell-sidebar .shell-nav__link > .shell-nav__icon[data-icon]'
  );
  for (const icon of icons) {
    const name = icon.dataset.icon ?? '';
    const box = icon.getBoundingClientRect();
    if (icon.closest('[inert]') || seen.has(name) || box.top < nav.top || box.bottom > nav.bottom) {
      continue;
    }
    seen.add(name);
    icon.style.setProperty('view-transition-name', `rail-icon-${name}`);
    named.push(icon);
  }
  return named;
}

/**
 * Runs `apply` (the state change) with the fold animation, or plainly where the
 * browser has no view transitions or the user prefers reduced motion. A second
 * call while one runs finishes the first at once.
 */
export function animateSidebarFold(apply: () => void): void {
  const doc = document as TransitionDocument;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const sidebar = document.querySelector<HTMLElement>('.shell-sidebar');
  if (reduced || !sidebar || !doc.startViewTransition) {
    apply();
    return;
  }
  running?.skipTransition();
  widening?.cancel();

  const root = document.documentElement;
  const page = document.querySelector<HTMLElement>('.shell-main > .shell-content');
  root.dataset.vt = SIDEBAR_FOLD_VT;
  let named = nameVisibleIcons();
  const clearNames = (): void =>
    named.forEach((icon) => icon.style.removeProperty('view-transition-name'));

  const transition = doc.startViewTransition(() => {
    const before = sidebar.offsetWidth;
    clearNames();
    flushSync(apply);
    named = nameVisibleIcons();
    const css = getComputedStyle(root);
    // Starts from the width the page had, so nothing jumps on the first frame.
    widening =
      page?.animate(
        { marginLeft: [`${before - sidebar.offsetWidth}px`, '0px'] },
        {
          duration: cssTimeToMs(css.getPropertyValue('--duration-slow')),
          easing: css.getPropertyValue('--ease-out').trim() || 'ease-out',
        }
      ) ?? null;
    widening?.pause();
  });
  running = transition;
  transition.ready.then(
    () => widening?.play(),
    () => widening?.finish()
  );
  void transition.finished
    .catch(() => undefined)
    .finally(() => {
      if (running !== transition) return;
      clearNames();
      running = null;
      if (root.dataset.vt === SIDEBAR_FOLD_VT) delete root.dataset.vt;
    });
}
