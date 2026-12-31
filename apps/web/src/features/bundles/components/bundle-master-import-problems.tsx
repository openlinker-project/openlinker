/**
 * Bundles the automatic import did not take (#4770)
 *
 * On the bundles list: the product master's bundles whose last import was
 * refused or kept, with the reason for each and a link to the bundle or its
 * product. Nothing renders while there are none.
 *
 * @module apps/web/src/features/bundles/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { useConnectionsQuery } from '../../connections';
import { useBundleMasterImportsQuery } from '../hooks/use-bundle-queries';
import type { BundleMasterImportAttentionItem } from '../api/bundles.types';
import { describeMasterImportReason } from '../lib/master-import-copy';

export function BundleMasterImportProblems(): ReactElement | null {
  const copy = useMessages('bundles').masterImport;
  const plural = usePlural();
  const imports = useBundleMasterImportsQuery(true);
  const connections = useConnectionsQuery(undefined, {
    enabled: (imports.data?.total ?? 0) > 0,
  });

  if (imports.isError) {
    return (
      <Alert tone="error" data-testid="bundle-master-imports-failed">
        {copy.listFailed}
      </Alert>
    );
  }
  const data = imports.data;
  if (data === undefined || data.total === 0) {
    return null;
  }
  const nameOf = (connectionId: string): string =>
    connections.data?.find((connection) => connection.id === connectionId)?.name ??
    copy.masterFallback;
  const label = (item: BundleMasterImportAttentionItem): string => {
    const name = item.product.name ?? item.product.sku ?? item.externalProductId;
    return item.product.sku !== null && item.product.name !== null
      ? `${name} (${item.product.sku})`
      : name;
  };

  return (
    <Alert
      tone="warning"
      title={plural(data.total, copy.listTitle)}
      data-testid="bundle-master-imports"
    >
      <p>{copy.listIntro}</p>
      <ul>
        {data.items.map((item) => (
          <li key={`${item.connectionId}:${item.externalProductId}`} data-testid="bundle-master-import-row">
            <strong>{label(item)}</strong>
            {' - '}
            {describeMasterImportReason(copy.reason, item.reason, nameOf(item.connectionId), item.componentIds)}{' '}
            {item.variantId !== null && item.reason === 'edited-in-openlinker' ? (
              <Link to={`/products/bundles/${encodeURIComponent(item.variantId)}`}>{copy.openBundle}</Link>
            ) : (
              <Link to={`/products/${encodeURIComponent(item.productId)}`}>{copy.openProduct}</Link>
            )}
          </li>
        ))}
      </ul>
      {data.items.length < data.total ? (
        <p>{interpolate(copy.listShown, { shown: data.items.length, total: data.total })}</p>
      ) : null}
    </Alert>
  );
}
