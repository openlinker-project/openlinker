/**
 * useSalesDocumentConnections (#4437)
 *
 * The two kinds of connection the per-channel screens name: sales CHANNELS (an order's source, the
 * `OrderSource` capability) and PROVIDERS (connections that issue a document, `Invoicing` /
 * `Fiscalization`). A connection is known by its name; the platform is only its logo and a hint.
 *
 * `channelOf` / `providerOf` answer for any id, including one a rule still names after its
 * connection was deleted, so a screen can say "deleted" instead of dropping the row.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import { useMemo } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import {
  resolveTriggerModelForKind,
  useConnectionsQuery,
  type Connection,
} from '../../connections';
import { usePlatforms } from '../../../shared/plugins';
import type { SalesDocumentIssueMode } from '../api/sales-document-channel.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import type { SalesDocumentConnectionRef } from './connection-mark';
import { issueModeOf } from './issue-mode';

export type SalesDocumentConnectionState = 'active' | 'disabled' | 'deleted';

export interface SalesDocumentChannel {
  id: string;
  connection: SalesDocumentConnectionRef;
  state: SalesDocumentConnectionState;
}

export interface SalesDocumentProvider extends SalesDocumentChannel {
  kinds: ConcreteDocumentKind[];
  /** When this connection issues the given kind. */
  modeFor: (kind: ConcreteDocumentKind) => SalesDocumentIssueMode;
  /** The daily batch time for a kind, e.g. "23:00"; empty when the batch is not daily. */
  batchTimeFor: (kind: ConcreteDocumentKind) => string;
}

export interface SalesDocumentConnections {
  query: UseQueryResult<Connection[]>;
  /** Channels that can bring orders, not deleted. */
  channels: SalesDocumentChannel[];
  providers: SalesDocumentProvider[];
  channelOf: (id: string) => SalesDocumentChannel;
  providerOf: (id: string) => SalesDocumentProvider;
}

function stateOf(connection: Connection | undefined): SalesDocumentConnectionState {
  if (!connection || connection.status === 'archived') return 'deleted';
  return connection.status === 'disabled' ? 'disabled' : 'active';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function batchTime(connection: Connection, kind: ConcreteDocumentKind): string {
  const sd = isRecord(connection.config.salesDocument) ? connection.config.salesDocument : {};
  const schedules = isRecord(sd.batchSchedules) ? sd.batchSchedules : {};
  const schedule = schedules[kind];
  return isRecord(schedule) && schedule.frequency === 'daily' && typeof schedule.time === 'string'
    ? schedule.time
    : '';
}

export function useSalesDocumentConnections(): SalesDocumentConnections {
  const query = useConnectionsQuery();
  const platforms = usePlatforms();

  return useMemo(() => {
    const all = query.data ?? [];
    const byId = new Map(all.map((c) => [c.id, c]));
    const ref = (c: Connection | undefined, id: string): SalesDocumentConnectionRef => ({
      // A deleted connection the API no longer lists keeps a short id rather than a blank.
      name: c?.name ?? `#${id.slice(0, 8)}`,
      platformType: c?.platformType ?? '',
      platformLabel: c
        ? platforms.find((p) => p.platformType === c.platformType)?.displayName ?? c.platformType
        : '',
    });
    const channelOf = (id: string): SalesDocumentChannel => {
      const c = byId.get(id);
      return { id, connection: ref(c, id), state: stateOf(c) };
    };
    const providerOf = (id: string): SalesDocumentProvider => {
      const c = byId.get(id);
      const kinds: ConcreteDocumentKind[] = [];
      if (c?.enabledCapabilities.includes('Fiscalization')) kinds.push('fiscal-receipt');
      if (c?.enabledCapabilities.includes('Invoicing')) kinds.push('invoice');
      return {
        ...channelOf(id),
        kinds,
        modeFor: (kind) =>
          c ? issueModeOf(resolveTriggerModelForKind(c.config, kind).model) : 'manual',
        batchTimeFor: (kind) => (c ? batchTime(c, kind) : ''),
      };
    };
    const live = all.filter((c) => c.status !== 'archived');
    return {
      query,
      channels: live
        .filter((c) => c.enabledCapabilities.includes('OrderSource'))
        .map((c) => channelOf(c.id)),
      providers: live
        .filter(
          (c) =>
            c.enabledCapabilities.includes('Invoicing') ||
            c.enabledCapabilities.includes('Fiscalization')
        )
        .map((c) => providerOf(c.id)),
      channelOf,
      providerOf,
    };
  }, [query, platforms]);
}
