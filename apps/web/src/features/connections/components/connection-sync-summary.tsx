/**
 * Connection Sync Summary
 *
 * One still row under the connection header that answers "is data moving?"
 * before the operator opens a tab (#4451): when orders were last imported, when
 * the catalogue was last reconciled, when the last job succeeded, and whether
 * the shop pushes changes by webhook. Each cell appears only when the
 * connection does that kind of work, reads data the health panels already
 * fetch (same queries, so no extra requests), and never animates: a value
 * changes only when the state does.
 *
 * A paused connection says so in every cell instead of showing stale times as
 * if they were current.
 *
 * @module features/connections/components
 */
import type { ReactElement, ReactNode } from 'react';
import { renderRich, useMessages } from '../../../shared/i18n';
import { TimeDisplay } from '../../../shared/ui/time-display';
import type { Connection } from '../api/connections.types';
import { useCatalogTrustQuery } from '../hooks/use-catalog-trust-query';
import { useConnectionSyncStatusQuery } from '../hooks/use-connection-sync-status-query';

interface ConnectionSyncSummaryProps {
  connection: Connection;
  /** Opens the tab that holds the webhook action. */
  onOpenActions: () => void;
}

interface Cell {
  key: string;
  name: string;
  value: ReactNode;
  sub: ReactNode;
}

export function ConnectionSyncSummary({
  connection,
  onOpenActions,
}: ConnectionSyncSummaryProps): ReactElement | null {
  const copy = useMessages('connections').connectionDetailPage.summary;
  const capabilities = connection.enabledCapabilities;
  const isOrderSource = capabilities.includes('OrderSource');
  const isProductMaster = capabilities.includes('ProductMaster');
  const syncStatus = useConnectionSyncStatusQuery(connection.id);
  const catalogTrust = useCatalogTrustQuery(connection.id, { enabled: isProductMaster });
  // error and needs_reauth are not paused: their last times are what you diagnose them by.
  const paused = connection.status === 'disabled' || connection.status === 'archived';
  const webhooks = connection.config.webhooksConfigured;

  const when = (iso: string | null | undefined, empty: string): ReactNode =>
    paused ? copy.paused : iso ? <TimeDisplay iso={iso} format="relative" /> : empty;
  // The API keeps no status-change time, only updatedAt, which any later edit
  // also moves - so this says "last changed", never "paused since".
  const pausedSub = renderRich(copy.pausedSub, {
    date: () => <TimeDisplay iso={connection.updatedAt} format="relative" />,
  });

  const cells: Cell[] = [];
  if (isOrderSource) {
    cells.push({
      key: 'orders',
      name: copy.orders.name,
      value: when(syncStatus.data?.orderImport?.lastImportedAt, copy.never),
      sub: copy.orders.sub,
    });
  }
  if (isProductMaster) {
    cells.push({
      key: 'catalog',
      name: copy.catalog.name,
      value: when(catalogTrust.data?.lastReconcileCompletedAt, copy.never),
      sub: copy.catalog.sub,
    });
  }
  cells.push({
    key: 'jobs',
    name: copy.jobs.name,
    value: when(syncStatus.data?.lastSucceededAt, copy.never),
    sub: copy.jobs.sub,
  });
  // Only a platform that registers webhooks stores this flag.
  if (typeof webhooks === 'boolean') {
    cells.push({
      key: 'webhooks',
      name: copy.webhooks.name,
      value: webhooks ? copy.webhooks.on : copy.webhooks.off,
      sub: webhooks ? (
        copy.webhooks.onSub
      ) : (
        <>
          {copy.webhooks.offSub}{' '}
          <button type="button" className="connection-summary__link" onClick={onOpenActions}>
            {copy.webhooks.action}
          </button>
        </>
      ),
    });
  }

  return (
    <section className="connection-summary" aria-label={copy.title}>
      {cells.map((cell) => (
        <div key={cell.key} className="connection-summary__cell" data-paused={paused || undefined}>
          <span className="connection-summary__name">{cell.name}</span>
          <span className="connection-summary__value">{cell.value}</span>
          <span className="connection-summary__sub">{paused && cell.key !== 'webhooks' ? pausedSub : cell.sub}</span>
        </div>
      ))}
    </section>
  );
}
