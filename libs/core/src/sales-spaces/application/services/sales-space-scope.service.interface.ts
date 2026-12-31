/**
 * Sales space Scope Service Interface
 *
 * @module libs/core/src/sales-spaces/application/services
 */
import type { SalesSpaceScope } from '../../domain/types/sales-space-scope';

export interface ISalesSpaceScopeService {
  /** What may work with this connection. An unknown connection belongs to no sales space. */
  forConnection(connectionId: string): Promise<SalesSpaceScope>;
  /** The same for many, with the sales spaces read once. */
  forConnections(connectionIds: readonly string[]): Promise<ReadonlyMap<string, SalesSpaceScope>>;
  /**
   * For a pick made by hand, or saved earlier than the sales spaces were split.
   *
   * @throws ConnectionsOfDifferentSalesSpacesError
   */
  assertMayWorkTogether(sourceConnectionId: string, otherConnectionId: string): Promise<void>;
}
