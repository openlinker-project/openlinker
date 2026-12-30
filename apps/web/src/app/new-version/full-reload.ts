/**
 * Reloading into the new build (#4466)
 *
 * Unsaved work is guarded by plain `beforeunload` listeners in some fifteen
 * forms. Asking those listeners directly, with an event nobody else sees, keeps
 * them the only place that knows whether a form is dirty.
 *
 * @module app/new-version
 */
const DOCUMENT_TIMEOUT_MS = 5_000;

let released = false;

/**
 * Must run at boot, before any form mounts: listeners on `window` fire in the
 * order they were added, and this one has to be first to silence the browser's
 * own prompt after the operator already answered ours.
 */
export function installUnloadRelease(target: Window = window): void {
  target.addEventListener('beforeunload', (event) => {
    if (released) event.stopImmediatePropagation();
  });
}

/** True when some form on the page would ask before the tab is closed. */
export function hasUnsavedChanges(): boolean {
  const probe = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(probe);
  return probe.defaultPrevented;
}

/**
 * Reloads without asking again. A proxy may have let the browser cache the
 * document, and then a plain reload can bring the old build back, so the
 * document is fetched past the cache first.
 */
export async function reloadIntoNewBuild(): Promise<void> {
  try {
    await fetch(window.location.href, {
      cache: 'reload',
      signal: AbortSignal.timeout(DOCUMENT_TIMEOUT_MS),
    });
  } catch {
    // Offline or slow: the reload below still does what it can.
  }
  released = true;
  window.location.reload();
}
