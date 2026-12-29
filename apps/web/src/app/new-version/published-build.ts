/**
 * Which build the server publishes now (#4466)
 *
 * Reads `/version.json` and remembers the answer when it names another build
 * than the one running in this tab. An SPA server answers a missing file with
 * `200` and `index.html`, so the status proves nothing: only JSON carrying a
 * well-formed build id counts, and anything else leaves the last answer alone.
 *
 * A module store, not a query: `main.tsx` asks for a check from its
 * `vite:preloadError` handler, outside React and its query client.
 *
 * @module app/new-version
 */
import { BUILD_ID } from '../../shared/config/build-id';

export interface PublishedBuild {
  readonly buildId: string;
  readonly version: string;
}

export const CHECK_INTERVAL_MS = 5 * 60_000;
/** Switching windows back and forth must not ask the server each time. */
export const MIN_RECHECK_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;

let newer: PublishedBuild | null = null;
let inFlight: Promise<void> | null = null;
let lastCheckAt = Number.NEGATIVE_INFINITY;
const listeners = new Set<() => void>();

export function parsePublishedBuild(body: string): PublishedBuild | null {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { buildId, version } = value as Record<string, unknown>;
  if (typeof buildId !== 'string' || !/^[\w.-]{1,64}$/.test(buildId)) return null;
  return { buildId, version: typeof version === 'string' ? version : '' };
}

export function getNewerBuild(): PublishedBuild | null {
  return newer;
}

export function subscribeToNewerBuild(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Never rejects: not knowing is not worth telling the operator about. */
export function checkPublishedBuild(): Promise<void> {
  if (!BUILD_ID) return Promise.resolve();
  inFlight ??= readPublishedBuild().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function readPublishedBuild(): Promise<void> {
  lastCheckAt = Date.now();
  try {
    const response = await fetch('/version.json', {
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return;
    const published = parsePublishedBuild(await response.text());
    if (!published) return;
    const next = published.buildId === BUILD_ID ? null : published;
    if (next?.buildId === newer?.buildId) return;
    newer = next;
    listeners.forEach((listener) => {
      listener();
    });
  } catch {
    // Offline or timed out; the next check asks again.
  }
}

/**
 * Checks now, every five minutes, and whenever the operator returns to the tab.
 * A hidden tab does not ask: coming back to it does.
 */
export function watchPublishedBuild(): () => void {
  const check = (): void => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastCheckAt < MIN_RECHECK_MS) return;
    void checkPublishedBuild();
  };
  check();
  const timer = window.setInterval(check, CHECK_INTERVAL_MS);
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
  };
}
