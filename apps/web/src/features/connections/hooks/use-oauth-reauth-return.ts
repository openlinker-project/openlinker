/**
 * OAuth re-auth return (#4569)
 *
 * Used by a provider's callback page. When the login it is finishing was a
 * one-click re-authentication, the operator is sent back to the connection
 * they started from: a toast on success, and on failure the reason in that
 * connection's re-auth banner. A callback for a new connection is left to the
 * page, unchanged.
 *
 * @module features/connections/hooks
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import {
  clearOAuthReauth,
  peekOAuthReauth,
  type OAuthReauthReturn,
  type OAuthReauthReturnState,
} from '../lib/oauth-reauth-return';

export type OAuthCallbackResult =
  | { status: 'pending' }
  | { status: 'success' }
  | { status: 'cancelled' }
  /** `code` is the API error code when there is one; `message` is already described for the operator. */
  | { status: 'error'; code?: string; message: string };

/** True when this callback finishes a re-authentication; the page should then show only its pending state. */
export function useOAuthReauthReturn(
  platformType: string,
  platformLabel: string,
  result: OAuthCallbackResult,
): boolean {
  const [connectionId] = useState(() => peekOAuthReauth(platformType));
  const navigate = useNavigate();
  const { showToast } = useToast();
  const copy = useMessages('connections').oauthReauth;
  const done = useRef(false);

  const code = result.status === 'error' ? result.code : undefined;
  const message = result.status === 'error' ? result.message : undefined;
  useEffect(() => {
    if (connectionId === null || result.status === 'pending' || done.current) return;
    done.current = true;
    clearOAuthReauth();
    const to = `/connections/${connectionId}`;

    if (result.status === 'success') {
      showToast({
        tone: 'success',
        title: interpolate(copy.toastTitle, { platform: platformLabel }),
        description: copy.toastBody,
      });
      void navigate(to, { replace: true });
      return;
    }
    // An already-consumed state is a double load of a login that went through: nothing to report.
    if (code === 'OAUTH_STATE_INVALID') {
      void navigate(to, { replace: true });
      return;
    }
    const outcome: OAuthReauthReturn =
      result.status === 'cancelled'
        ? { outcome: 'cancelled' }
        : code === 'OAUTH_ACCOUNT_MISMATCH'
          ? { outcome: 'account-mismatch' }
          : { outcome: 'failed', message: message ?? '' };
    const state: OAuthReauthReturnState = { oauthReauth: outcome };
    void navigate(to, { replace: true, state });
  }, [connectionId, result.status, code, message, navigate, showToast, copy, platformLabel]);

  return connectionId !== null;
}
