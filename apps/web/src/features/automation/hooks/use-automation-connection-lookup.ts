import { useCallback } from 'react';
import { useConnectionsQuery } from '../../connections';

/**
 * Connection names for the rule sentence, and whether auto-dispatch is on.
 *
 * Both come from the one connections list the rest of the app already caches.
 * A failed or pending read leaves names unresolved (the card says "unknown
 * connection") and auto-dispatch off, so the label-clash note never appears on
 * a guess.
 */
export function useAutomationConnectionLookup(): {
  connectionName: (connectionId: string) => string | null;
  autoDispatchOn: boolean;
} {
  const connections = useConnectionsQuery().data;
  const connectionName = useCallback(
    (connectionId: string): string | null =>
      connections?.find((connection) => connection.id === connectionId)?.name ?? null,
    [connections],
  );
  const oms = connections?.find((connection) => connection.platformType === 'openlinker');
  const autoDispatch = oms?.config.autoDispatch;
  const autoDispatchOn =
    typeof autoDispatch === 'object' &&
    autoDispatch !== null &&
    (autoDispatch as { enabled?: unknown }).enabled === true;
  return { connectionName, autoDispatchOn };
}
