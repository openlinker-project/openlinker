/**
 * useConnectionCheck
 *
 * Asks a platform whether it answers and accepts the login. Nothing is sent to
 * a shop beyond that probe, and only the answer about the login is saved.
 *
 * @module features/sales-spaces/hooks
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ApiError } from '../../../shared/api/api-error';

/** `silent`: did not answer, which says nothing about the login. `untested`: there is no way to ask. */
export type CheckAnswer = 'ok' | 'refused' | 'silent' | 'untested';

const AT_ONCE = 3;

export interface ConnectionCheck {
  /** The sales space whose connections were asked last. */
  salesSpaceId: string | null;
  running: boolean;
  /** The accounts being asked right now. */
  asking: readonly string[];
  answers: Readonly<Record<string, CheckAnswer>>;
  /** Asks one connection. */
  ask: (connectionId: string) => Promise<CheckAnswer>;
  /** Asks them all; one that refuses does not stop the rest. */
  askAll: (salesSpaceId: string, connectionIds: readonly string[]) => Promise<void>;
  /** A repaired connection is not asked again. */
  passed: (connectionId: string) => void;
}

type State = Pick<ConnectionCheck, 'salesSpaceId' | 'running' | 'asking' | 'answers'>;
const IDLE: State = { salesSpaceId: null, running: false, asking: [], answers: {} };

export function useConnectionCheck(refresh: () => Promise<void>): ConnectionCheck {
  const api = useApiClient();
  const [state, setState] = useState<State>(IDLE);
  const run = useRef(0);
  // Leaving the page stops the asking.
  useEffect(
    () => () => {
      run.current += 1;
    },
    []
  );

  const probe = useCallback(
    async (id: string): Promise<CheckAnswer> => {
      try {
        const { success, outcome } = await api.connections.test(id, { recordLogin: true });
        if (success) return 'ok';
        if (outcome === 'unauthorized') return 'refused';
        return outcome === 'unsupported' ? 'untested' : 'silent';
      } catch (cause) {
        return cause instanceof ApiError && cause.status === 400 ? 'untested' : 'silent';
      }
    },
    [api]
  );

  const ask = useCallback(
    async (id: string): Promise<CheckAnswer> => {
      const answer = await probe(id);
      await refresh();
      return answer;
    },
    [probe, refresh]
  );

  const askAll = useCallback(
    async (salesSpaceId: string, ids: readonly string[]): Promise<void> => {
      run.current += 1;
      const mine = run.current;
      const current = (): boolean => run.current === mine;
      const waiting = [...ids];
      setState({ salesSpaceId, running: true, asking: [], answers: {} });
      const worker = async (): Promise<void> => {
        for (let id = waiting.shift(); id !== undefined && current(); id = waiting.shift()) {
          const asked = id;
          setState((old) => ({ ...old, asking: [...old.asking, asked] }));
          const answer = await probe(asked);
          if (!current()) return;
          setState((old) => ({
            ...old,
            asking: old.asking.filter((x) => x !== asked),
            answers: { ...old.answers, [asked]: answer },
          }));
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
      if (!current()) return;
      await refresh();
      if (current()) setState((old) => ({ ...old, running: false }));
    },
    [probe, refresh]
  );

  const passed = useCallback((id: string): void => {
    setState((old) => ({ ...old, answers: { ...old.answers, [id]: 'ok' } }));
  }, []);

  return { ...state, ask, askAll, passed };
}
