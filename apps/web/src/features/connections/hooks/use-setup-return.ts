/**
 * useSetupReturn
 *
 * Takes a login that started inside the connections page back to its place in
 * the queue, whether it went through, was refused or had expired.
 *
 * @module features/connections/hooks
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMessages } from '../../../shared/i18n';
import { clearSetupReturn, peekSetupReturn, type SetupReturnState } from '../lib/embedded-setup';
import type { OAuthCallbackResult } from './use-oauth-reauth-return';

/** `true` while this callback belongs to the queue: the page only shows that it is loading. */
export function useSetupReturn(oauthState: string | null, result: OAuthCallbackResult): boolean {
  const [back] = useState(() => peekSetupReturn(oauthState));
  const navigate = useNavigate();
  const { cancelled } = useMessages('connections').oauthReauth.outcome;
  const done = useRef(false);
  const message = result.status === 'error' ? result.message : undefined;
  const connectionId = result.status === 'success' ? result.connectionId : undefined;
  useEffect(() => {
    if (back === null || result.status === 'pending' || done.current) return;
    done.current = true;
    clearSetupReturn();
    // The page drops the reason when the account turns out to be connected: a second
    // load of a login that went through also answers with an error.
    const failed = result.status === 'cancelled' ? cancelled : message;
    const state: SetupReturnState = {
      ...(failed ? { setupLoginFailed: failed } : {}),
      ...(back.shared && connectionId ? { setupShared: connectionId } : {}),
    };
    void navigate(back.to, { replace: true, state });
  }, [back, result.status, connectionId, message, cancelled, navigate]);
  return back !== null;
}
