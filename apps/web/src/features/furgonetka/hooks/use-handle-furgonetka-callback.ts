import { useEffect, useRef, useState } from 'react';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { FurgonetkaCallbackResponse } from '../api/furgonetka.api';

export type FurgonetkaCallbackState =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'success'; data: FurgonetkaCallbackResponse }
  | { status: 'error'; error: unknown };

/**
 * Sends the Furgonetka redirect's code and state to the API once, then removes
 * them from the address bar so the one-time code is not kept in history.
 *
 * Plain state rather than `useMutation` for the reason the Allegro and Shopify
 * callback hooks record: the mutation observer does not reliably re-render
 * after a fetch started on a fresh full-page navigation. The ref guard keeps a
 * StrictMode double effect from spending the code twice.
 */
export function useHandleFurgonetkaCallback(
  redirect: { code: string; state: string } | null,
): FurgonetkaCallbackState {
  const apiClient = useApiClient();
  const calledRef = useRef(false);
  const [state, setState] = useState<FurgonetkaCallbackState>({ status: 'idle' });

  useEffect(() => {
    if (calledRef.current || redirect === null) return;
    calledRef.current = true;
    window.history.replaceState({}, '', window.location.pathname);
    setState({ status: 'pending' });
    apiClient.furgonetka
      .handleCallback(redirect.code, redirect.state)
      .then((data) => setState({ status: 'success', data }))
      .catch((error: unknown) => setState({ status: 'error', error }));
  }, [apiClient, redirect]);

  return state;
}
