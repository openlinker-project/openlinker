import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { setActiveLocale } from '../shared/i18n/active-locale';
import { loadMessages } from '../shared/i18n/messages';
import { LOCALE_STORAGE_KEY } from '../shared/i18n/resolve-locale';

// Tests locate elements by English text (#3859, ADR-081). Start every test in
// English with no stored choice, whatever the deployment default becomes.
beforeEach(() => {
  setActiveLocale('en');
  try {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    // A personal column layout (#4557) written by one test must not re-shape the next test's table.
    Object.keys(window.localStorage)
      .filter((key) => key.startsWith('ol.saved-views.layout.'))
      .forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // Storage unavailable: nothing was stored either.
  }
});

// Auto-unmount rendered components after every test. Without this, components
// leak across tests within a file and their `useEffect` cleanups never run —
// notably Radix Toast's `ToastAnnounce` schedules a 1-second `window.setTimeout`
// (`@radix-ui/react-toast/dist/index.mjs:477`) that fires after happy-dom is
// torn down, surfacing as an unhandled "ReferenceError: window is not defined"
// that fails CI even when every assertion passes. RTL only registers this
// hook automatically when `globals: true` is set in the vitest config; we
// don't use globals, so we register it explicitly here.
afterEach(() => {
  cleanup();
  // A LocaleProvider writes the module-level active locale and <html lang>;
  // reset both so one test's language never leaks into the next.
  setActiveLocale('en');
  document.documentElement.lang = '';
});

// main.tsx loads the opening language before the first paint; tests mount
// providers directly, so every language is loaded once up front and a switch
// in a test applies in the same render, as it does after the app has started.
await loadMessages('pl');

// happy-dom (and jsdom) do not fully implement HTMLDialogElement.showModal / .close
// with proper focus management. These stubs mirror the browser behaviours that our
// components rely on in tests:
//   showModal — marks the dialog open and remembers the previously-focused element
//   close     — closes the dialog and restores focus (matching native browser behaviour)
const previouslyFocused = new WeakMap<HTMLDialogElement, HTMLElement | null>();

HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement): void {
  previouslyFocused.set(
    this,
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  this.setAttribute('open', '');
};

HTMLDialogElement.prototype.close = function (this: HTMLDialogElement): void {
  this.removeAttribute('open');
  previouslyFocused.get(this)?.focus();
};

// ────────────────────────────────────────────────────────────────────
// Layout dimensions stub
//
// happy-dom does not compute layout — every element's clientHeight /
// offsetHeight / clientWidth / offsetWidth is 0. TanStack Virtual reads
// clientHeight from its scroll element to decide which rows to render,
// so the virtualized DataTable body comes back empty in tests.
//
// These stubs return a fixed 800 px on every element so virtualization
// yields rows and any other layout-dependent code gets sensible
// defaults. Consequence: tests asserting "element has zero size" will
// see 800 and may behave unexpectedly — scope such assertions with
// `vi.spyOn(el, 'clientHeight').mockReturnValue(0)` inside the test
// when needed. No existing test depends on observing zero dimensions.
// ────────────────────────────────────────────────────────────────────
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  get() {
    return 800;
  },
});
Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
  configurable: true,
  get() {
    return 800;
  },
});
Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
  configurable: true,
  get() {
    return 800;
  },
});
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
  configurable: true,
  get() {
    return 800;
  },
});
