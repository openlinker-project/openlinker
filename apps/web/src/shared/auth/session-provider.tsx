import { createContext, useCallback, useEffect, useMemo, useState, type PropsWithChildren, type ReactElement } from 'react';
import type { SessionAdapter } from './session-adapter';
import { ANONYMOUS_SESSION, type Session } from './session.types';

export interface SessionContextValue {
  adapter: SessionAdapter;
  isReady: boolean;
  session: Session;
  clearSession: () => Promise<void>;
  /** Resolves with the freshly-fetched session so callers can react to it
   * without a second `adapter.getSession()` round-trip (the `session` state
   * update above is async and won't reflect in the same tick). */
  refreshSession: () => Promise<Session>;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

interface SessionProviderProps extends PropsWithChildren {
  adapter: SessionAdapter;
}

export function SessionProvider({ adapter, children }: SessionProviderProps): ReactElement {
  const [session, setSession] = useState<Session>(ANONYMOUS_SESSION);
  const [isReady, setIsReady] = useState(false);

  const refreshSession = useCallback(async (): Promise<Session> => {
    const nextSession = await adapter.getSession();
    setSession(nextSession);
    setIsReady(true);
    return nextSession;
  }, [adapter]);

  const clearSession = useCallback(async (): Promise<void> => {
    // Anonymous BEFORE the logout request: on a slow network a locked bench
    // otherwise kept its way back to the app, and the app re-signed in from
    // the still-valid refresh cookie (#4340).
    setSession(ANONYMOUS_SESSION);
    await adapter.clearSession();
  }, [adapter]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const value = useMemo<SessionContextValue>(
    () => ({
      adapter,
      isReady,
      session,
      clearSession,
      refreshSession,
    }),
    [adapter, clearSession, isReady, refreshSession, session],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
