/**
 * Credentials focus
 *
 * Route state that asks the edit-connection page to open the plugin's
 * credentials panel and put the caret in its first field (#4447). Sent by the
 * links that lead an operator to enter a credential again (the re-authentication
 * and missing-credentials banners, the paused order-import row); read by a
 * plugin `CredentialsPanel`. Plain data, so senders in core never import a
 * plugin.
 *
 * @module features/connections/lib
 */
export const CREDENTIALS_FOCUS_STATE = { focusField: 'credentials' } as const;

/** True when the current route was opened with {@link CREDENTIALS_FOCUS_STATE}. */
export function isCredentialsFocusRequested(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as { focusField?: unknown }).focusField === CREDENTIALS_FOCUS_STATE.focusField
  );
}
