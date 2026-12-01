/**
 * Shell handover from the pack bench (#4340)
 *
 * The bench renders the same top bar as every other page, but under its own
 * layout, so leaving `/bench` mounts `AppShell` fresh, and `AppShell` plays
 * its first-load fade (`.shell--app`) on mount: the whole shell, the top bar
 * and the logo with it, blinked to transparent and faded back in. A route
 * change inside the app never shows that, so leaving the bench must not
 * either.
 *
 * The bench layout registers itself while it is mounted. `AppShell` asks
 * during its first render, which happens before React unmounts the bench
 * layout it replaces (layout-effect cleanups run in the commit that follows),
 * so the answer is still "the bench is on screen" on exactly that render.
 *
 * @module app
 */
let benchShellsMounted = 0;

/** Called by the bench layout on mount; the returned function unregisters it. */
export function registerBenchShell(): () => void {
  benchShellsMounted += 1;
  return () => {
    benchShellsMounted = Math.max(0, benchShellsMounted - 1);
  };
}

/** True while the bench layout is on screen, i.e. when `AppShell` is about to replace it. */
export function isBenchShellMounted(): boolean {
  return benchShellsMounted > 0;
}
