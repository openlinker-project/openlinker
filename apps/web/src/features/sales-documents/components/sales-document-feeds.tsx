/**
 * SalesDocumentFeeds (#4437) - "Kto co wystawia"
 *
 * Which connection issues which document, and for which channels, read off the same rows the
 * matrix draws (a held line feeds nobody). Connections no rule or default uses fold into one line.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { buildMatrixRows } from '../lib/matrix-rows';
import type { RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import type { SalesDocumentDefaultValue } from './sales-document-default-row';
import { ConnectionLogo } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { IssueMode } from './issue-mode';

const KINDS: readonly ConcreteDocumentKind[] = ['invoice', 'fiscal-receipt'];

export interface SalesDocumentFeedsProps {
  rules: readonly SalesDocumentChannelRule[];
  channelIds: readonly string[];
  fallback: SalesDocumentDefaultValue | null;
  connections: SalesDocumentConnections;
  text: RuleCopy;
}

export function SalesDocumentFeeds({
  rules,
  channelIds,
  fallback,
  connections,
  text,
}: SalesDocumentFeedsProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const feed = new Map<string, Record<ConcreteDocumentKind, Set<string>>>();
  const add = (
    connectionId: string,
    kind: ConcreteDocumentKind,
    names: readonly string[]
  ): void => {
    const entry = feed.get(connectionId) ?? {
      invoice: new Set<string>(),
      'fiscal-receipt': new Set<string>(),
    };
    for (const n of names) entry[kind].add(n);
    feed.set(connectionId, entry);
  };
  const rows = buildMatrixRows(rules, channelIds, {
    showUnknown: true,
    isDeleted: (id) => connections.channelOf(id).state === 'deleted',
  });
  for (const row of rows) {
    const names = row.members.map((c) =>
      c ? connections.channelOf(c).connection.name : copy.common.unknownSourceLower
    );
    for (const rule of row.rules)
      if (!row.clash.has(rule.id)) add(rule.connectionId, rule.documentKind, names);
    if (!row.catchAll && fallback) add(fallback.connectionId, fallback.kind, names);
  }
  const busy = [...feed.keys()];
  const idle = connections.providers.filter((p) => !feed.has(p.id));

  return (
    <ul className="sd-feeds">
      {busy.map((id) => {
        const provider = connections.providerOf(id);
        const entry = feed.get(id);
        const kinds = KINDS.filter((k) => (entry?.[k].size ?? 0) > 0);
        const modeKind = kinds[0] ?? 'invoice';
        return (
          <li key={id}>
            <span className="sd-feeds__who" title={provider.connection.platformLabel}>
              <ConnectionLogo connection={provider.connection} size={30} />
              <span className="sd-feeds__name">
                <b>{provider.connection.name}</b>
                <IssueMode
                  mode={provider.modeFor(modeKind)}
                  batchTime={provider.batchTimeFor(modeKind)}
                />
              </span>
            </span>
            {kinds.map((k) => (
              <p key={k} className="sd-feeds__line">
                <DocumentKindChip kind={k} size="sm" />
                <span>{text.list([...(entry?.[k] ?? [])], 'comma', 4)}</span>
              </p>
            ))}
          </li>
        );
      })}
      {idle.length > 0 ? (
        <li className="sd-feeds__idle">
          <span className="sd-stack">
            {idle.slice(0, 3).map((p) => (
              <ConnectionLogo key={p.id} connection={p.connection} size={22} />
            ))}
          </span>
          <span>
            {interpolate(copy.market.feeds.unused, {
              names: text.list(
                idle.map((p) => p.connection.name),
                'comma',
                3
              ),
            })}
          </span>
        </li>
      ) : null}
    </ul>
  );
}
