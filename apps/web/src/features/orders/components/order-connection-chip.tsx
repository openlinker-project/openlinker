/**
 * Order connection chip
 *
 * A connection the order page names (the shipping-notice rows, the failed
 * destination alert), as the shared platform-dotted `ConnectionChip`: the
 * name, and a link to the connection where the chip links. Resolved from the
 * one batched connections read, so a page of rows costs one request.
 *
 * @module features/orders/components
 */
import type { ReactElement } from 'react';
import { usePlatforms } from '../../../shared/plugins';
import { ConnectionChip, readConnectionEnvironment, useConnectionsQuery } from '../../connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../mappings';

export function OrderConnectionChip({ connectionId }: { connectionId: string }): ReactElement {
  const connections = useConnectionsQuery();
  const platforms = usePlatforms();
  const connection = (connections.data ?? []).find((c) => c.id === connectionId);
  return (
    <ConnectionChip
      connectionId={connectionId}
      name={connection?.name ?? null}
      loading={connections.isLoading}
      channel={{
        platformType: connection?.platformType,
        label: connection ? resolvePlatformLabel(platforms, connection.platformType) : null,
        shortLabel: connection ? resolvePlatformShortLabel(platforms, connection.platformType) : null,
        environment: readConnectionEnvironment(connection?.config),
      }}
    />
  );
}
