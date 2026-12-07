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
 * The same holds the other way round for the bench's own first-load fade.
 *
 * @module app
 */
function mountRegistry(): { register: () => () => void; isMounted: () => boolean } {
  let mounted = 0;
  return {
    register: () => {
      mounted += 1;
      return () => {
        mounted = Math.max(0, mounted - 1);
      };
    },
    isMounted: () => mounted > 0,
  };
}

const benchShells = mountRegistry();
const appShells = mountRegistry();

/** Called by the bench layout on mount; the returned function unregisters it. */
export const registerBenchShell = benchShells.register;

/** True while the bench layout is on screen, i.e. when `AppShell` is about to replace it. */
export const isBenchShellMounted = benchShells.isMounted;

/**
 * The other direction: `AppShell` registers itself, so the bench layout can
 * skip the same first-load fade when it replaces the app rather than arriving
 * cold (a reload, a sign-in straight to `/bench`).
 */
export const registerAppShell = appShells.register;

/** True while `AppShell` is on screen, i.e. when the bench layout is about to replace it. */
export const isAppShellMounted = appShells.isMounted;
