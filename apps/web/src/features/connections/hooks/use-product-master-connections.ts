import type { UseQueryResult } from '@tanstack/react-query';
import { useConnectionsQuery } from './use-connections-query';
import { useEmbeddedSetup } from '../lib/embedded-setup';
import type { Connection } from '../api/connections.types';

export interface ProductMasterConnectionsResult {
  connectionsQuery: UseQueryResult<Connection[]>;
  productMasterConnections: Connection[];
  autoSelectedConnectionId: string | undefined;
}

/**
 * Returns active ProductMaster connections and auto-selects the only one if exactly one exists.
 * Encapsulates the fetch + filter + auto-select pattern used in integration setup forms.
 */
export function useProductMasterConnections(): ProductMasterConnectionsResult {
  const connectionsQuery = useConnectionsQuery();
  // Inside a sales space's setup only that sales space's shops can be the source of products.
  const salesSpaceId = useEmbeddedSetup()?.salesSpaceId;

  const productMasterConnections = (connectionsQuery.data ?? []).filter(
    (c) => 
      c.status === 'active' &&
      c.enabledCapabilities.includes('ProductMaster') &&
      (salesSpaceId === undefined || c.salesSpaceId === salesSpaceId),
  );

  const autoSelectedConnectionId =
    productMasterConnections.length === 1 ? productMasterConnections[0].id : undefined;

  return { connectionsQuery, productMasterConnections, autoSelectedConnectionId };
}
