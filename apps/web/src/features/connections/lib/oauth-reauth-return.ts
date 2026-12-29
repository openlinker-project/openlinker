/**
 * OAuth re-authentication round trip (#4569).
 *
 * The provider login leaves the app, so the connection the operator started
 * from is remembered in sessionStorage before the redirect. The provider's
 * callback page reads it to tell a re-authentication from a new connection,
 * and sends the operator back to that connection with the outcome in the
 * history state, where the re-auth banner shows it.
 *
 * @module features/connections/lib
 */

const STORAGE_KEY = 'openlinker.oauthReauth';

/** What can go wrong on the way back; success is a toast, not a banner line. */
export const OAuthReauthOutcomeValues = ['account-mismatch', 'cancelled', 'failed'] as const;
export type OAuthReauthOutcome = (typeof OAuthReauthOutcomeValues)[number];

export interface OAuthReauthReturn {
  outcome: OAuthReauthOutcome;
  /** Present on `failed`: the reason, already in the operator's language. */
  message?: string;
}

/** The history-state shape the callback page navigates with. */
export interface OAuthReauthReturnState {
  oauthReauth: OAuthReauthReturn;
  /** Which connection it was about, for a page that shows several. */
  connectionId?: string;
  platformType?: string;
}

interface PendingReauth {
  connectionId: string;
  platformType: string;
  /** The OAuth `state` of this login; only the callback carrying it is this re-authentication. */
  state: string;
  /** The page to go back to, when it is not the connection's own. */
  returnTo?: string;
}

/** Called right before the browser leaves for the provider login. */
export function rememberOAuthReauth(pending: PendingReauth): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
  } catch {
    // Storage blocked: the callback then treats the login as a new connection, as before #4569.
  }
}

/**
 * The connection a re-authentication of this platform started from, or null
 * when the callback belongs to a new connection. Matched on the callback's
 * OAuth `state`, so an entry left by an abandoned login cannot claim a later
 * new-connection callback. Reads without clearing, so a double render cannot
 * lose it; {@link clearOAuthReauth} clears it.
 */
export function peekOAuthReauth(platformType: string, state: string | null): string | null {
  if (!state) return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingReauth>;
    return parsed.platformType === platformType &&
      parsed.state === state &&
      typeof parsed.connectionId === 'string'
      ? parsed.connectionId
      : null;
  } catch {
    return null;
  }
}

/** Where the login asked to go back to; only the application's own connections page is accepted. */
export function peekOAuthReauthPage(): string | null {
  try {
    const { returnTo } = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? '{}'
    ) as Partial<PendingReauth>;
    return typeof returnTo === 'string' && /^\/connections(\?|$)/.test(returnTo) ? returnTo : null;
  } catch {
    return null;
  }
}

export function clearOAuthReauth(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

/** The outcome carried in a location's state, or null when there is none. */
export function readOAuthReauthReturn(state: unknown): OAuthReauthReturn | null {
  if (typeof state !== 'object' || state === null || !('oauthReauth' in state)) return null;
  const value = (state as { oauthReauth: unknown }).oauthReauth;
  if (typeof value !== 'object' || value === null) return null;
  const { outcome, message } = value as { outcome?: unknown; message?: unknown };
  if (!(OAuthReauthOutcomeValues as readonly unknown[]).includes(outcome)) return null;
  return {
    outcome: outcome as OAuthReauthOutcome,
    ...(typeof message === 'string' ? { message } : {}),
  };
}

/** Leaves the app for the provider login. A function of its own so tests can replace it. */
export function redirectToProvider(url: string): void {
  window.location.assign(url);
}
